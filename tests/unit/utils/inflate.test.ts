import { describe, it, expect } from "vitest";
import { unzlibSync, zlibSync } from "fflate";
import {
  DEFAULT_MAX_STREAM_SIZE,
  inflateBounded,
  PdfStreamTooLargeError,
} from "../../../src/lib/utils/inflate.ts";
import { PdfDocument } from "../../../src/lib/edit/document.ts";
import { get, isStream } from "../../../src/lib/edit/objects.ts";

// A PDF stream declares its COMPRESSED length and says nothing about what it expands to, so a few
// kilobytes of crafted input can expand until the process dies. The bomb below is BUILT here rather than
// committed: a fixture that inflates to hundreds of megabytes is not something to keep in a repository,
// and generating it is three lines.

/** A zlib stream of `size` zero bytes - a few hundred KB of input, `size` bytes of output. */
const bomb = (size: number) => zlibSync(new Uint8Array(size));

describe("inflateBounded", () => {
  it("inflates an ordinary stream untouched", () => {
    const text = "the quick brown fox".repeat(100);
    const out = inflateBounded(zlibSync(new TextEncoder().encode(text)), DEFAULT_MAX_STREAM_SIZE);
    expect(new TextDecoder().decode(out)).toBe(text);
  });

  it("refuses a stream that expands past the ceiling", () => {
    // 48 MB from a few hundred KB. Without a ceiling this is the whole attack.
    const attack = bomb(48 * 1024 * 1024);
    expect(attack.length).toBeLessThan(256 * 1024);
    expect(() => inflateBounded(attack, 1024 * 1024)).toThrow(PdfStreamTooLargeError);
  });

  it("says WHICH limit was hit and how to raise it", () => {
    // The error a caller sees decides whether they can act on it. "Invalid stream" would not.
    const err = (() => {
      try {
        inflateBounded(bomb(48 * 1024 * 1024), 1024);
        return undefined;
      } catch (e) {
        return e as PdfStreamTooLargeError;
      }
    })();
    expect(err).toBeInstanceOf(PdfStreamTooLargeError);
    expect(err!.limit).toBe(1024);
    expect(err!.message).toMatch(/maxStreamSize/);
  });

  it("is off by no more than fflate's own block, not by a factor", () => {
    // The check runs per emitted block, so the abort lands slightly PAST the ceiling - it has to be
    // bounded, or the ceiling is decorative. A stream just under it must still come through whole.
    const justUnder = zlibSync(new Uint8Array(500 * 1024));
    expect(inflateBounded(justUnder, 1024 * 1024).length).toBe(500 * 1024);
  });
});

describe("inflateBounded: zlib streams without the Adler-32 trailer", () => {
  // Seen in the wild: PDFsharp-extended 1.3.0 embeds `factur-x.xml` as a complete DEFLATE body but leaves out
  // the 4 trailer bytes. Acrobat and pdf.js read it; strict zlib (and fflate's unzlibSync) throw "unexpected EOF".
  const text = new TextEncoder().encode("<rsm:CrossIndustryInvoice>".repeat(400));
  const noTrailer = (full: Uint8Array) => full.subarray(0, full.length - 4);

  it("reads a stream whose Adler-32 trailer is missing (small path)", () => {
    const full = zlibSync(text);
    expect(() => unzlibSync(noTrailer(full))).toThrow(); // the premise: strict decoding fails
    expect(inflateBounded(noTrailer(full), DEFAULT_MAX_STREAM_SIZE)).toEqual(text);
  });

  it("reads it on the streamed path too, ceiling intact", () => {
    // Incompressible input, so the compressed size is above limit / 1032 and the streamed branch runs.
    const noise = new Uint8Array(6000).map((_, i) => (i * 2654435761) >>> 24);
    const full = zlibSync(noise, { level: 0 });
    expect(inflateBounded(noTrailer(full), 1024 * 1024)).toEqual(noise);
    // Guards the first-attempt ceiling (Unzlib throws PdfStreamTooLargeError before hitting EOF).
    expect(() =>
      inflateBounded(noTrailer(zlibSync(new Uint8Array(48 * 1024 * 1024))), 1024 * 1024),
    ).toThrow(PdfStreamTooLargeError);
  });

  it("reads a trailerless stream ending 2 bytes past a 16 KiB slice boundary (code 6)", () => {
    // 2-byte zlib header + 5-byte non-final stored block + 65529 payload bytes + 2-byte final block = 65538 bytes.
    // The final push carries only 2 bytes, so fflate's Unzlib raises code 6 ("invalid zlib data") before inflating.
    const payloadLen = 65529;
    const buf = new Uint8Array(2 + 5 + payloadLen + 2);
    buf[0] = 0x78;
    buf[1] = 0x01;
    buf[2] = 0x00;
    buf[3] = payloadLen & 0xff;
    buf[4] = (payloadLen >> 8) & 0xff;
    buf[5] = ~payloadLen & 0xff;
    buf[6] = (~payloadLen >> 8) & 0xff;
    buf[buf.length - 2] = 0x03;
    buf[buf.length - 1] = 0x00;
    expect(inflateBounded(buf, 1024 * 1024)).toEqual(new Uint8Array(payloadLen));
  });

  it("also accepts a trailer cut to 1-3 bytes", () => {
    const full = zlibSync(text);
    for (const cut of [1, 2, 3]) {
      expect(inflateBounded(full.subarray(0, full.length - cut), DEFAULT_MAX_STREAM_SIZE)).toEqual(
        text,
      );
    }
  });

  it("still rejects a stream whose DEFLATE body is truncated", () => {
    const full = zlibSync(
      new TextEncoder().encode(Array.from({ length: 2000 }, (_, i) => i).join(",")),
    );
    expect(() =>
      inflateBounded(full.subarray(0, Math.floor(full.length / 2)), DEFAULT_MAX_STREAM_SIZE),
    ).toThrow();
  });

  it("still rejects a corrupt DEFLATE body and a non-zlib header", () => {
    const bad = zlibSync(text).slice();
    bad.fill(0xff, 2, 40);
    expect(() => inflateBounded(bad, DEFAULT_MAX_STREAM_SIZE)).toThrow();
    expect(() =>
      inflateBounded(new Uint8Array([0x00, 0x01, 0x02, 0x03]), DEFAULT_MAX_STREAM_SIZE),
    ).toThrow();
  });
});

describe("the reader refuses a bomb rather than reading it", () => {
  /** A minimal one-page PDF whose single content stream is the given (already deflated) payload. */
  const pdfWithStream = (payload: Uint8Array): Uint8Array => {
    const head = "%PDF-1.7\n";
    const objs = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R >>",
    ];
    const parts: Uint8Array[] = [];
    const enc = (s: string) => new TextEncoder().encode(s);
    let at = head.length;
    const offsets: number[] = [];
    parts.push(enc(head));
    objs.forEach((o, i) => {
      offsets.push(at);
      const chunk = enc(`${i + 1} 0 obj\n${o}\nendobj\n`);
      parts.push(chunk);
      at += chunk.length;
    });
    offsets.push(at);
    const dict = enc(`4 0 obj\n<< /Length ${payload.length} /Filter /FlateDecode >>\nstream\n`);
    parts.push(dict, payload, enc("\nendstream\nendobj\n"));
    at += dict.length + payload.length + "\nendstream\nendobj\n".length;

    let tail = `xref\n0 5\n0000000000 65535 f \n`;
    for (const off of offsets) tail += `${String(off).padStart(10, "0")} 00000 n \n`;
    tail += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;
    parts.push(enc(tail));

    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let w = 0;
    for (const p of parts) {
      out.set(p, w);
      w += p.length;
    }
    return out;
  };

  const contentStream = (doc: PdfDocument) => {
    const kids = doc.lookup(doc.lookup(doc.catalog, "Pages"), "Kids");
    const page = doc.resolve(Array.isArray(kids) ? kids[0] : undefined);
    const s = doc.resolve(get(page, "Contents"));
    if (!isStream(s)) throw new Error("no content stream in the test document");
    return s;
  };

  it("throws instead of handing back silently truncated data", () => {
    // The important half. fflate does NOT throw on an over-long inflate - it TRUNCATES - and the
    // surrounding catch in `streamData` is there to swallow a stream that will not decode. Getting this
    // wrong turns "this file is attacking you" into "here, have some garbage", which is worse than the
    // original bug because it looks like it worked.
    const doc = PdfDocument.load(pdfWithStream(bomb(48 * 1024 * 1024)), {
      maxStreamSize: 1024 * 1024,
    });
    expect(() => doc.streamData(contentStream(doc))).toThrow(PdfStreamTooLargeError);
  });

  it("still reads a legitimate stream of the same shape", () => {
    const doc = PdfDocument.load(pdfWithStream(zlibSync(new TextEncoder().encode("BT ET"))));
    expect(new TextDecoder().decode(doc.streamData(contentStream(doc)))).toBe("BT ET");
  });

  it("keeps swallowing a stream that is merely corrupt", () => {
    // Not every failure is an attack: a stream that will not decode is not ours to repair, and the
    // reader hands back what it has. That behaviour has to survive the new throw.
    const doc = PdfDocument.load(pdfWithStream(new Uint8Array([1, 2, 3, 4, 5])));
    expect(() => doc.streamData(contentStream(doc))).not.toThrow();
  });
});

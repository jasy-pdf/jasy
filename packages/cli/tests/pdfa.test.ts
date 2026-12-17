import { describe, it, expect } from "vitest";
import { zlibSync } from "fflate";
import { renderZugferd } from "@jasy/e-invoice";
import { checkPdfA3 } from "../src/core/pdfa.ts";
import type { PdfObject } from "../../../src/lib/edit/objects.ts";
import { nextObjectNumber, withObjectStreams } from "./support/object-streams.ts";

const invoice = {
  number: "RE-1",
  issueDate: "2026-06-19",
  currency: "EUR",
  seller: {
    name: "M GmbH",
    vatId: "DE123456789",
    address: { city: "Berlin", postCode: "10115", country: "DE" },
  },
  buyer: { name: "K AG", address: { city: "Bonn", postCode: "53113", country: "DE" } },
  lines: [
    {
      name: "Service",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 100,
      vat: { category: "S" as const, ratePercent: 19 },
    },
  ],
};

describe("checkPdfA3 — structural PDF/A-3 + ZUGFeRD checks", () => {
  it("passes a conformant ZUGFeRD PDF/A-3 (every structural check green)", async () => {
    const { bytes } = await renderZugferd(invoice);
    const report = checkPdfA3(bytes);
    expect(report.ok).toBe(true);
    expect(report.checks.every((c) => c.ok)).toBe(true);
  });

  it("flags a PDF that lost its PDF/A identification", async () => {
    const { bytes } = await renderZugferd(invoice);
    const tampered = Buffer.from(
      Buffer.from(bytes)
        .toString("latin1")
        .replace(/pdfaid:part/g, "pdfaid:xxxx"),
      "latin1",
    );
    const report = checkPdfA3(tampered);
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.id === "pdfa-part")?.ok).toBe(false);
  });
});

/**
 * Most foreign PDFs keep their objects compressed in object streams. A check that searched the raw
 * bytes found nothing there: "missing" where all was present (every FeRD sample failed), and
 * "clean" where JavaScript hid in a compressed object.
 */
describe("checkPdfA3 reads a PDF whose objects sit in object streams", () => {
  const rendered = renderZugferd(invoice).then((r) => r.bytes);
  const root = (bytes: Uint8Array) =>
    Number(/\/Root (\d+) 0 R/.exec(Buffer.from(bytes).toString("latin1"))![1]);

  it("passes it like the same file uncompressed - veraPDF calls both compliant", async () => {
    const bytes = await rendered;
    const packed = withObjectStreams(bytes);
    expect(Buffer.from(packed).toString("latin1")).toContain("/Type /ObjStm");
    const report = checkPdfA3(packed);
    expect(report.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("finds a JavaScript action inside a compressed object", async () => {
    const bytes = await rendered;
    const catalog = root(bytes);
    const script = {
      kind: "dict" as const,
      map: new Map<string, PdfObject>([
        ["S", { kind: "name", name: "JavaScript" }],
        ["JS", { kind: "string", bytes: new TextEncoder().encode("app.alert(1)"), hex: false }],
      ]),
    };
    const packed = withObjectStreams(bytes, (num, object) => {
      if (num === catalog && typeof object === "object" && object && "map" in object) {
        object.map.set("OpenAction", script);
      }
      return object;
    });
    const report = checkPdfA3(packed);
    expect(report.checks.find((c) => c.id === "no-javascript")?.ok).toBe(false);
  });

  it("finds a font without its program inside a compressed object", async () => {
    const packed = withObjectStreams(await rendered, (_num, object) => {
      if (typeof object === "object" && object && "map" in object) {
        const type = object.map.get("Type");
        if (type && typeof type === "object" && "name" in type && type.name === "FontDescriptor") {
          object.map.delete("FontFile2");
        }
      }
      return object;
    });
    const fonts = checkPdfA3(packed).checks.find((c) => c.id === "fonts-embedded");
    expect(fonts?.ok).toBe(false);
  });
});

describe("checkPdfA3 reads what a PDF may write indirectly, or hostile", () => {
  const rendered = renderZugferd(invoice).then((r) => r.bytes);
  const name = (n: string): PdfObject => ({ kind: "name", name: n });
  const isDict = (o: PdfObject): o is Extract<PdfObject, { kind: "dict" }> =>
    typeof o === "object" && o !== null && !Array.isArray(o) && o.kind === "dict";
  const isStreamObject = (o: PdfObject): o is Extract<PdfObject, { kind: "stream" }> =>
    typeof o === "object" && o !== null && !Array.isArray(o) && o.kind === "stream";
  const trailerNumber = (bytes: Uint8Array, key: string) =>
    Number(new RegExp(`/${key} (\\d+) 0 R`).exec(Buffer.from(bytes).toString("latin1"))![1]);

  it("follows a filter given as a reference: an indirect /LZWDecode is still LZW", async () => {
    const bytes = await rendered;
    // A bare name object, and one stream that names its filter by reference to it.
    const filter = nextObjectNumber(bytes);
    let pointed = false;
    const packed = withObjectStreams(
      bytes,
      (_num, object) => {
        if (!pointed && isStreamObject(object)) {
          object.dict.map.set("Filter", { kind: "ref", num: filter, gen: 0 });
          pointed = true;
        }
        return object;
      },
      [name("LZWDecode")],
    );
    expect(checkPdfA3(packed).checks.find((c) => c.id === "no-lzw")?.ok).toBe(false);
  });

  it("counts a simple font with no descriptor as not embedded", async () => {
    const bytes = await rendered;
    // Helvetica, named and not embedded.
    const helvetica: PdfObject = {
      kind: "dict",
      map: new Map<string, PdfObject>([
        ["Type", name("Font")],
        ["Subtype", name("Type1")],
        ["BaseFont", name("Helvetica")],
      ]),
    };
    const packed = withObjectStreams(bytes, undefined, [helvetica]);
    const fonts = checkPdfA3(packed).checks.find((c) => c.id === "fonts-embedded");
    expect(fonts?.ok).toBe(false);
  });

  it("fails the XMP checks, not the command, on metadata that inflates past the reader's ceiling", async () => {
    const bytes = await rendered;
    const catalog = trailerNumber(bytes, "Root");
    let metadata = -1;
    const packed = withObjectStreams(bytes, (num, object) => {
      if (num === catalog && isDict(object)) {
        const ref = object.map.get("Metadata") as { num: number };
        metadata = ref.num;
      }
      return object;
    });
    // 70 MB of zeros, a few kilobytes deflated: past the 64 MB ceiling.
    const bomb = zlibSync(new Uint8Array(70 * 1024 * 1024));
    const hostile = withObjectStreams(packed, (num, object) => {
      if (num === metadata && isStreamObject(object)) {
        object.dict.map.set("Filter", name("FlateDecode"));
        object.raw = bomb;
      }
      return object;
    });
    let report: ReturnType<typeof checkPdfA3> | undefined;
    expect(() => (report = checkPdfA3(hostile))).not.toThrow();
    expect(report!.checks.find((c) => c.id === "xmp")?.ok).toBe(false);
  });
});

describe("checkPdfA3 never passes what it could not read, nor refuses what is well formed", () => {
  const rendered = renderZugferd(invoice).then((r) => r.bytes);
  const asDict = (map: [string, PdfObject][]): PdfObject => ({ kind: "dict", map: new Map(map) });
  const named = (n: string): PdfObject => ({ kind: "name", name: n });

  it("fails what needs every object when an object stream inflates past the ceiling", async () => {
    const packed = withObjectStreams(await rendered);
    let report: ReturnType<typeof checkPdfA3> | undefined;
    expect(() => (report = checkPdfA3(packed, { maxStreamSize: 64 }))).not.toThrow();
    for (const id of ["no-javascript", "no-lzw", "fonts-embedded"]) {
      expect(report!.checks.find((c) => c.id === id)).toMatchObject({ ok: false });
    }
  });

  it("finds JavaScript at the end of a long chain of /Next actions", async () => {
    let action: PdfObject = asDict([
      ["S", named("JavaScript")],
      ["JS", { kind: "string", bytes: new TextEncoder().encode("app.alert(1)"), hex: false }],
    ]);
    for (let i = 0; i < 40; i++)
      action = asDict([
        ["S", named("GoTo")],
        ["Next", action],
      ]);
    const packed = withObjectStreams(await rendered, undefined, [action]);
    expect(checkPdfA3(packed).checks.find((c) => c.id === "no-javascript")?.ok).toBe(false);
  });

  it.each([
    ["an attribute in single quotes, spaced", `pdfaid:part = '3' pdfaid:conformance = 'B'`],
    [
      "elements with whitespace",
      `<pdfaid:part> 3 </pdfaid:part><pdfaid:conformance> B </pdfaid:conformance>`,
    ],
  ])("reads the PDF/A identification as %s", async (_form, identification) => {
    const bytes = await rendered;
    const xmp = Buffer.from(bytes)
      .toString("latin1")
      .match(/<\?xpacket begin[\s\S]*?<\?xpacket end[^>]*>/)![0];
    const changed = xmp
      .replace(/<pdfaid:part>\s*3\s*<\/pdfaid:part>|pdfaid:part="3"/, "")
      .replace(/<pdfaid:conformance>\s*B\s*<\/pdfaid:conformance>|pdfaid:conformance="B"/, "")
      .replace(
        "</rdf:Description>",
        `${identification.startsWith("<") ? identification : ""}</rdf:Description>`,
      )
      .replace(
        /<rdf:Description /,
        `<rdf:Description ${identification.startsWith("<") ? "" : identification} `,
      );
    const packed = withObjectStreams(bytes, (_num, object) => {
      if (
        typeof object === "object" &&
        object &&
        "dict" in object &&
        object.dict.map.get("Subtype")
      ) {
        const sub = object.dict.map.get("Subtype") as { name?: string };
        if (sub.name === "XML" && Buffer.from(bytes).toString("latin1").includes("pdfaid")) {
          object.dict.map.delete("Filter");
          object.raw = new TextEncoder().encode(changed);
        }
      }
      return object;
    });
    const report = checkPdfA3(packed);
    expect(report.checks.find((c) => c.id === "pdfa-part")?.ok).toBe(true);
    expect(report.checks.find((c) => c.id === "pdfa-conformance")?.ok).toBe(true);
  });
});

describe("checkPdfA3 walks a huge array without overflowing the stack", () => {
  it("reads an array of 300,000 members", async () => {
    const huge: PdfObject = Array.from({ length: 300_000 }, () => 0);
    const packed = withObjectStreams((await renderZugferd(invoice)).bytes, undefined, [huge]);
    expect(checkPdfA3(packed).checks.find((c) => c.id === "no-javascript")?.ok).toBe(true);
  });
});

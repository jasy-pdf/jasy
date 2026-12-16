import { describe, it, expect } from "vitest";
import { decodeXml } from "../../src/read/decode.ts";
import { NotAnInvoiceError } from "../../src/read/errors.ts";

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

describe("decodeXml", () => {
  it("reads UTF-8 by default, with or without a byte-order mark", () => {
    const text = `<R>Bäckerei Müller €</R>`;
    const utf8 = new TextEncoder().encode(text);
    expect(decodeXml(utf8)).toBe(text);
    expect(decodeXml(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toBe(text);
  });

  it("reads the encoding the declaration names", () => {
    const xml = `<?xml version="1.0" encoding="ISO-8859-1"?><R>Bäckerei</R>`;
    expect(decodeXml(latin1(xml))).toContain("Bäckerei");
  });

  it("reads UTF-16 by its byte-order mark", () => {
    const text = `<R>Größe</R>`;
    const le = new Uint8Array(2 + text.length * 2);
    le.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) {
      le[2 + i * 2] = text.charCodeAt(i) & 0xff;
      le[3 + i * 2] = text.charCodeAt(i) >> 8;
    }
    expect(decodeXml(le)).toBe(text);
  });

  it("refuses bytes that are not valid in the declared encoding, never repairs them", () => {
    // "ä" in Latin-1 is 0xE4, which is a broken sequence in UTF-8.
    expect(() => decodeXml(latin1(`<R>Bäckerei</R>`))).toThrow(NotAnInvoiceError);
  });

  it("refuses an encoding it does not read", () => {
    expect(() => decodeXml(latin1(`<?xml version="1.0" encoding="EBCDIC-US"?><R/>`))).toThrow(
      /EBCDIC-US/,
    );
  });
});

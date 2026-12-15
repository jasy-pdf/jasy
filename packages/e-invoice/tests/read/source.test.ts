import { describe, it, expect } from "vitest";
import { renderToBytes, Document, Page, Text } from "@jasy/pdf";
import { renderZugferd } from "../../src/render.ts";
import { openSource } from "../../src/read/source.ts";
import { InvoiceReadError, NotAnInvoiceError } from "../../src/read/errors.ts";
import type { ReadWarning } from "../../src/read/warnings.ts";
import { hardInvoice } from "../support/hard-numbers.ts";

const xml = (n: string) => new TextEncoder().encode(`<Invoice id="${n}"/>`);

/** A plain PDF carrying the given files - no XMP, as a careless producer would write it. */
const pdfWith = (files: string[], encrypt?: { userPassword: string; ownerPassword?: string }) =>
  renderToBytes(Document([Page([Text("x")])]), {
    attachments: files.map((name) => ({ name, data: xml(name), mimeType: "text/xml" })),
    ...(encrypt ? { encrypt } : {}),
  });

const open = async (input: Uint8Array | string) => {
  const warnings: ReadWarning[] = [];
  const source = await openSource(input, warnings);
  return { ...source, codes: warnings.map((w) => w.code) };
};

describe("openSource", () => {
  it("takes XML bytes and strings as they are", async () => {
    expect((await open(xml("a"))).xml).toBe(`<Invoice id="a"/>`);
    expect((await open(`<X/>`)).container).toBe("xml");
  });

  it("finds the invoice by the file name the XMP declares, for each profile we write", async () => {
    for (const profile of ["en16931", "xrechnung"] as const) {
      const { bytes, xml: written } = await renderZugferd(hardInvoice, { profile });
      const source = await open(bytes);
      expect(source.container).toBe("pdf");
      expect(source.fileName).toBe(profile === "xrechnung" ? "xrechnung.xml" : "factur-x.xml");
      expect(source.xml).toBe(written);
      expect(source.xmp?.conformanceLevel).toBe(profile === "xrechnung" ? "XRECHNUNG" : "EN 16931");
      expect(source.codes).toEqual([]);
    }
  });

  it("falls back to the standard names without an XMP, and says so", async () => {
    const source = await open(await pdfWith(["timesheet.csv", "factur-x.xml"]));
    expect(source.fileName).toBe("factur-x.xml");
    expect(source.codes).toEqual(["invoice-file-guessed"]);
    expect(source.attachments.map((a) => a.name).sort()).toEqual(["factur-x.xml", "timesheet.csv"]);
  });

  it("reads the only XML when nothing carries a standard name, and says so", async () => {
    const source = await open(await pdfWith(["rechnung.xml"]));
    expect(source.fileName).toBe("rechnung.xml");
    expect(source.codes).toEqual(["invoice-file-guessed"]);
  });

  it("warns when two files claim to be the invoice (BR-HYBRID-16)", async () => {
    const source = await open(await pdfWith(["xrechnung.xml", "factur-x.xml"]));
    expect(source.fileName).toBe("factur-x.xml");
    expect(source.codes).toContain("invoice-file-ambiguous");
  });

  it("refuses a PDF without an invoice XML, listing what it does carry", async () => {
    await expect(open(await pdfWith([]))).rejects.toThrow(NotAnInvoiceError);
    await expect(open(await pdfWith(["a.xml", "b.xml"]))).rejects.toThrow(/"a\.xml", "b\.xml"/);
  });

  it("reads an encrypted PDF that opens without a password, and warns", async () => {
    const source = await open(
      await pdfWith(["factur-x.xml"], { userPassword: "", ownerPassword: "o" }),
    );
    expect(source.fileName).toBe("factur-x.xml");
    expect(source.codes).toContain("pdf-encrypted");
  });

  it("refuses a PDF that needs a password, by name", async () => {
    await expect(open(await pdfWith(["factur-x.xml"], { userPassword: "secret" }))).rejects.toThrow(
      InvoiceReadError,
    );
  });
});

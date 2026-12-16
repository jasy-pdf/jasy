import { describe, it, expect } from "vitest";
import { toDecimalString } from "@jasy/decy";
import { renderZugferd } from "@jasy/e-invoice";
import { readInvoice } from "../src/core/read.ts";

const invoice = {
  number: "RE-READ-1",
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

describe("readInvoice", () => {
  it("reads a ZUGFeRD PDF - detects PDF, extracts the XML, identifies it", async () => {
    const { bytes } = await renderZugferd(invoice);
    const r = await readInvoice(bytes);
    expect(r.isPdf).toBe(true);
    expect(r.meta).toMatchObject({ syntax: "CII", profile: "en16931" });
    expect(r.xml).toContain("CrossIndustryInvoice");
  });

  it("knows a PDF with junk before its header for one, as the reader does", async () => {
    const { bytes } = await renderZugferd(invoice);
    const r = await readInvoice(new Uint8Array([...Buffer.from("junk\r\n"), ...bytes]));
    expect(r.isPdf).toBe(true);
    expect(r.invoice?.number).toBe("RE-READ-1");
  });

  it("reads raw XML directly (not wrapped in a PDF)", async () => {
    const { xml } = await renderZugferd(invoice);
    const r = await readInvoice(Buffer.from(xml, "utf-8"));
    expect(r.isPdf).toBe(false);
    expect(r.xml).toBe(xml);
    expect(r.meta.syntax).toBe("CII");
  });

  it("parses the invoice + computes totals", async () => {
    const { bytes } = await renderZugferd(invoice);
    const r = await readInvoice(bytes);
    expect(r.invoice?.number).toBe("RE-READ-1");
    expect(r.invoice?.seller.name).toBe("M GmbH");
    expect(r.invoice?.lines).toHaveLength(1);
    expect(toDecimalString(r.totals!.grandTotal)).toBe("119.00"); // 100 net + 19% VAT
  });

  it("names why a file is no invoice instead of throwing", async () => {
    const r = await readInvoice(Buffer.from("<html><body>hello</body></html>"));
    expect(r.invoice).toBeUndefined();
    expect(r.meta.syntax).toBe("unknown");
    expect(r.error).toBeTruthy();
  });
});

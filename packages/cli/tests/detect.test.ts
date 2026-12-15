import { describe, it, expect } from "vitest";
import { toCII, toUBL, computeInvoice } from "@jasy/e-invoice";
import { describeInvoice } from "../src/core/detect.ts";
import { readInvoice } from "../src/core/read.ts";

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
const c = computeInvoice(invoice);
const label = async (xml: string) => describeInvoice((await readInvoice(Buffer.from(xml))).meta);

describe("describeInvoice", () => {
  it("calls an EN 16931 CII ZUGFeRD", async () => {
    expect(await label(toCII(invoice, c))).toBe("ZUGFeRD · EN 16931 (CII)");
  });
  it("names XRechnung in both syntaxes", async () => {
    expect(await label(toCII(invoice, c, "xrechnung"))).toBe("XRechnung (CII)");
    expect(await label(toUBL(invoice, c, "xrechnung"))).toBe("XRechnung (UBL)");
  });
  it("never calls a UBL ZUGFeRD", async () => {
    expect(await label(toUBL(invoice, c))).toBe("EN 16931 (UBL)");
  });
  it("says so when it is no e-invoice", async () => {
    expect(await label("<html/>")).toBe("not an e-invoice");
  });
});

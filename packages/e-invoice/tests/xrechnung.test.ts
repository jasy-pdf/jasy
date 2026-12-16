import { describe, it, expect } from "vitest";
import { toCII } from "../src/cii.ts";
import { computeInvoice } from "../src/compute.ts";
import { en16931Problems, xrechnungProblems } from "../src/profile-check.ts";
import { Invoice } from "../src/invoice.ts";

const complete: Invoice = {
  number: "RE-1",
  issueDate: "2026-06-18",
  currency: "EUR",
  // XRechnung insists on a delivery date or a service period; without one this fixture was not
  // actually complete, which the new pre-check caught.
  delivery: { date: "2026-06-15" },
  buyerReference: "04011000-12345-34",
  seller: {
    name: "Muster GmbH",
    vatId: "DE123456789",
    electronicAddress: { id: "rechnung@muster.de", scheme: "EM" },
    address: { city: "Berlin", postCode: "10115", country: "DE" },
    contacts: [{ name: "Erika Muster", phone: "+49 30 123", email: "kontakt@muster.de" }],
  },
  buyer: {
    name: "Amt",
    electronicAddress: { id: "amt@bund.de", scheme: "EM" },
    address: { city: "Bonn", postCode: "53113", country: "DE" },
  },
  lines: [
    {
      name: "Service",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 100,
      vat: { category: "S", ratePercent: 19 },
    },
  ],
  payment: {
    means: [{ code: "58", account: { iban: "DE02120300000000202051" } }],
    terms: [{ dueDate: "2026-07-02" }],
  },
};

describe("XRechnung profile", () => {
  it("emits the XRechnung guideline id + business process only for the xrechnung profile", () => {
    const xr = toCII(complete, computeInvoice(complete), "xrechnung");
    expect(xr).toContain("xrechnung_3.0");
    expect(xr).toContain("urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"); // BT-23 business process

    const en = toCII(complete, computeInvoice(complete), "en16931");
    expect(en).toContain("urn:cen.eu:en16931:2017</ram:ID>"); // plain EN16931 guideline
    expect(en).not.toContain("xrechnung_3.0");
    expect(en).not.toContain("BusinessProcess");
  });

  it("writes one preceding invoice in CII, as the XRechnung schema (CII D16B) allows, and refuses two", () => {
    const one: Invoice = { ...complete, precedingInvoices: [{ id: "RE-0" }] };
    const two: Invoice = {
      ...complete,
      precedingInvoices: [{ id: "RE-0" }, { id: "RE-00" }],
    };
    const count = (xml: string) => xml.split("<ram:InvoiceReferencedDocument>").length - 1;
    expect(count(toCII(one, computeInvoice(one), "xrechnung"))).toBe(1);
    expect(() => toCII(two, computeInvoice(two), "xrechnung")).toThrow(
      /one preceding invoice.*UBL/,
    );
    // Factur-X, which the EN 16931 profile follows, allows any number.
    expect(count(toCII(two, computeInvoice(two), "en16931"))).toBe(2);
  });

  it("pre-check passes a complete invoice, flags the missing B2G fields with guidance", () => {
    expect(xrechnungProblems(complete)).toEqual([]);

    const incomplete: Invoice = {
      ...complete,
      buyerReference: undefined,
      buyer: { ...complete.buyer, electronicAddress: undefined },
      seller: { ...complete.seller, contacts: [{ name: "Erika Muster" }] }, // no phone/email
    };
    const problems = xrechnungProblems(incomplete);
    expect(problems.some((p) => p.includes("Leitweg-ID"))).toBe(true);
    expect(problems.some((p) => p.includes("BT-49"))).toBe(true);
    expect(problems.some((p) => p.includes("BT-42"))).toBe(true);
    expect(problems.some((p) => p.includes("BT-43"))).toBe(true);
  });

  it("counts an identifier by its value: an empty id is no identifier", () => {
    const empty: Invoice = {
      ...complete,
      seller: { ...complete.seller, electronicAddress: { id: "", scheme: "EM" } },
      buyer: { ...complete.buyer, electronicAddress: { id: "" } },
    };
    const problems = xrechnungProblems(empty);
    expect(problems.some((p) => p.includes("BT-34"))).toBe(true);
    expect(problems.some((p) => p.includes("BT-49"))).toBe(true);

    const reverseCharge: Invoice = {
      ...complete,
      lines: complete.lines.map((l) => ({ ...l, vat: { category: "AE" } })),
      vatExemptionReasons: { AE: { text: "Reverse charge" } },
      buyer: { ...complete.buyer, vatId: undefined, legalRegistration: { id: "" } },
    };
    expect(en16931Problems(reverseCharge).some((p) => p.includes("BT-47"))).toBe(true);
  });
});

describe("an attachment link (BT-124)", () => {
  // BR-TMP-2, fatal since KoSIT 2.6.0: an absolute URL with a scheme, `^([a-zA-Z])([a-zA-Z0-9+.-])+:.*`.
  const withUrl = (url: string): Invoice => ({
    ...complete,
    supportingDocuments: [{ id: "TS-1", url }],
  });

  it.each(["www.example.com/doc.pdf", "/docs/doc.pdf", "doc.pdf"])("refuses %s", (url) => {
    expect(xrechnungProblems(withUrl(url)).some((p) => p.includes("BR-TMP-2"))).toBe(true);
  });

  it.each(["https://example.com/doc.pdf", "ftp://example.com/doc.pdf", "urn:isbn:0451450523"])(
    "accepts %s",
    (url) => {
      expect(xrechnungProblems(withUrl(url))).toEqual([]);
    },
  );
});

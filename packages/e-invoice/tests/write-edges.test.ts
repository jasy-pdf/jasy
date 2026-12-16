import { describe, it, expect } from "vitest";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";
import { computeInvoice } from "../src/compute.ts";
import { readInvoice } from "../src/read/read-invoice.ts";
import type { Invoice } from "../src/invoice.ts";
import { hardInvoice } from "./support/hard-numbers.ts";
import { extendedCii } from "./support/extended.ts";

// What a writer must not do quietly: drop a stated figure, put a value where it means something else,
// or write what the schema cannot read.

const cii = (invoice: Invoice) => toCII(invoice, computeInvoice(invoice));
const ubl = (invoice: Invoice) => toUBL(invoice, computeInvoice(invoice));
const line0 = hardInvoice.lines[0]!;
const oneLine = (line: Partial<Invoice["lines"][number]>): Invoice => ({
  ...hardInvoice,
  allowancesCharges: [],
  lines: [{ ...line0, ...line }],
});

describe("a figure the invoice states is written", () => {
  it("keeps stated allowance and charge totals without their entries", async () => {
    const summary: Invoice = {
      ...hardInvoice,
      allowancesCharges: [],
      totals: { ...hardInvoice.totals, allowanceTotal: 0, chargeTotal: 0 },
    };
    for (const write of [cii, ubl]) {
      const read = await readInvoice(write(summary));
      expect(read.invoice.totals).toMatchObject({ allowanceTotal: 0, chargeTotal: 0 });
    }
  });

  it("keeps the Extended figures of a stated VAT group in Extended CII", async () => {
    const source = (await readInvoice(cii(hardInvoice))).invoice;
    const groups = source.totals!.vatBreakdown!.map((g) => ({ ...g, lineTotal: 1, grandTotal: 2 }));
    const stated: Invoice = { ...source, totals: { ...source.totals, vatBreakdown: groups } };
    const back = (await readInvoice(extendedCii(stated))).invoice;
    expect(back.totals?.vatBreakdown?.[0]).toMatchObject({ lineTotal: 1, grandTotal: 2 });
  });
});

describe("a value lands only where it means what it says", () => {
  it("puts the mandate on the direct debit, not on the transfer before it", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      payment: {
        means: [{ code: "58", account: { iban: "DE02120300000000202051" } }, { code: "59" }],
        terms: [{ mandateReference: "MANDATE-1" }],
      },
    };
    const xml = ubl(invoice);
    const means = xml.split("<cac:PaymentMeans>").slice(1);
    expect(means[0]).not.toContain("MANDATE-1");
    expect(means[1]).toContain("<cac:PaymentMandate><cbc:ID>MANDATE-1</cbc:ID>");
  });

  it("refuses a mandate with no direct debit to hold it", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      payment: {
        means: [{ code: "58" }, { code: "30" }],
        terms: [{ mandateReference: "MANDATE-1" }],
      },
    };
    expect(() => ubl(invoice)).toThrow(/direct debit it belongs to/);
  });

  it("refuses a further gross price without the first, which it would be read back as", () => {
    const invoice = oneLine({ additionalPrices: [{ kind: "gross", amount: 12 }] });
    expect(() => extendedCii(invoice)).toThrow(/set grossPrice first/);
  });

  it("refuses a generated line id that an explicit one already uses", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      allowancesCharges: [],
      lines: [{ ...line0 }, { ...line0, id: "1" }],
    };
    expect(() => cii(invoice)).toThrow(/lines\[1\] has the id "1"/);
  });
});

describe("a derived value is derived only where it is exact", () => {
  it("derives the gross discount per the same base quantity", () => {
    const xml = cii(oneLine({ netUnitPrice: 10, grossPrice: { amount: 12 } }));
    expect(xml).toContain("<ram:ActualAmount>2.00</ram:ActualAmount>");
  });

  it("refuses to derive it across different base quantities", () => {
    const invoice = oneLine({
      netUnitPrice: 100,
      priceBaseQuantity: 100,
      grossPrice: { amount: 2, baseQuantity: { value: 1 } },
    });
    expect(() => cii(invoice)).toThrow(/gross price is per 1, the net price per 100/);
  });

  it("refuses an amount a number cannot carry to the cent", () => {
    const huge = oneLine({ netUnitPrice: 1e15, quantity: 1, vat: { category: "Z" } });
    const invoice: Invoice = {
      ...huge,
      lines: [
        ...huge.lines,
        { ...line0, id: "2", netUnitPrice: 0.01, quantity: 1, vat: { category: "Z" } },
      ],
    };
    expect(() => cii(invoice)).toThrow(/cannot be held exactly/);
  });

  it("writes a decimal without an exponent, which xs:decimal does not allow", () => {
    const xml = extendedCii(oneLine({ chargeFreeQuantity: { value: 0.0000001, unit: "C62" } }));
    expect(xml).toContain(">0.0000001</ram:ChargeFreeQuantity>");
    expect(xml).not.toMatch(/>\d(\.\d+)?e-\d+</);
  });
});

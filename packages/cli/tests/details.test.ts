import { describe, it, expect } from "vitest";
import { computeInvoice } from "@jasy/e-invoice";
import type { Invoice } from "@jasy/e-invoice";
import { detailLines, lineDetailLines, exportText, exportJson } from "../src/core/export.ts";
import { maximalInvoice } from "../../e-invoice/tests/support/maximal.ts";

/**
 * The text views show everything the model carries. Run against `maximalInvoice` for the same
 * reason the round-trip is: a field the model gains and the display does not fails here instead of
 * quietly not being shown.
 */

const base: Invoice = {
  number: "RE-1",
  issueDate: "2026-09-09",
  currency: "EUR",
  seller: { name: "S", address: { country: "DE" } },
  buyer: { name: "B", address: { country: "DE" } },
  lines: [
    {
      name: "L",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 100,
      vat: { category: "S", ratePercent: 19 },
    },
  ],
};

describe("every field the maximal invoice carries reaches the text", () => {
  const t = computeInvoice(maximalInvoice);
  const text = exportText(maximalInvoice, t);

  it.each([
    ["Skonto, with its deadline", /Skonto\s+2% if paid by 2026-/],
    ["the second Skonto tier with its own base", /Skonto\s+1% if paid by/],
    ["the direct-debit mandate", /Direct debit\s+mandate MARK-MANDATE/],
    ["the creditor id", /Creditor\s+MARK-CREDITORID/],
    ["the debited account", /Debited\s+MARK-DEBITEDIBAN/],
    ["the preceding invoices", /Corrects\s+MARK-PRECEDING \(2026-06-30\), MARK-PRECEDING2/],
    ["an attachment with its file", /Attached\s+MARK-DOCDESC \(MARK-DOCREF\) - MARK-DOCFILE\.csv/],
    ["an attachment that is a link", /Attached\s+MARK-DOCREF2 - https:\/\/example\.invalid/],
    [
      "a percentage discount as a rate, not only euros",
      /Discount\s+MARK-DOCALLOWANCE \(10% of 200\.00\)\s+-20\.00/,
    ],
    ["a fixed charge", /Charge\s+.*\+15\.00/],
    ["the rounding with its sign", /Rounding\s+\+0\.03/],
    ["the VAT total in the accounting currency", /VAT in CHF\s+42\.50/],
    ["the amount due when it differs from the total", /Due EUR/],
    ["a document note, tagged with its subject code", /Note\s+\[AAI\] MARK-DOCNOTE/],
    ["the sales order", /Sales order\s+MARK-SALESORDER/],
    ["the project", /Project\s+MARK-PROJECT/],
    ["the tender", /Tender\s+MARK-TENDER/],
    ["the object", /Object\s+MARK-OBJECT/],
    ["the cost centre", /Cost centre\s+MARK-BUYERACCOUNT/],
    ["a line's order line", /order line MARK-ORDERLINE/],
    ["a line's object", /object MARK-LINEOBJECT/],
    ["a line's cost centre", /cost centre MARK-LINEACCOUNT/],
    ["a line's origin", /origin CH/],
    ["a line's period", /period 2026-07-02 to 2026-07-20/],
    ["a line's percentage discount", /discount MARK-LINEALLOWANCE \(5% of 100\.00\) -5\.00/],
  ])("shows %s", (_what, pattern) => {
    expect(text).toMatch(pattern);
  });
});

describe("what is shown only when it is there", () => {
  it("prints no details block at all for the smallest invoice", () => {
    expect(detailLines(base, computeInvoice(base))).toEqual([]);
    expect(lineDetailLines(base.lines[0]!)).toEqual([]);
  });

  it("prints a note without a code when there is none", () => {
    const noted = {
      ...base,
      notes: [{ text: "Danke." }, { text: "Bitte Rechnungsnummer angeben." }],
    };
    const lines = detailLines(noted, computeInvoice(noted)).filter((l) => l.startsWith("Note"));
    expect(lines).toEqual(["Note         Danke.", "Note         Bitte Rechnungsnummer angeben."]);
  });

  it("prints no Due line when nothing moved the payable", () => {
    expect(exportText(base, computeInvoice(base))).not.toContain("Due");
  });

  it("prints Paid and Due once something is paid", () => {
    const paid = { ...base, paidAmount: 40 };
    const text = exportText(paid, computeInvoice(paid));
    expect(text).toMatch(/Paid\s+-40\.00/);
    expect(text).toMatch(/Due EUR\s+79\.00/);
  });

  it("prints a negative paid amount as an addition", () => {
    const paid = { ...base, paidAmount: -40 };
    const text = exportText(paid, computeInvoice(paid));
    expect(text).toMatch(/Paid\s+\+40\.00/);
    expect(text).toMatch(/Due EUR\s+159\.00/);
  });
});

describe("a paid amount is explained in every text view", () => {
  // `detailLines` feeds `jasy read`, the TUI and the TXT export alike.
  it("is part of the shared details, with its sign", () => {
    const paid = { ...base, paidAmount: 40 };
    expect(detailLines(paid, computeInvoice(paid))).toContain("Paid         -40.00");
    const back = { ...base, paidAmount: -40 };
    expect(detailLines(back, computeInvoice(back))).toContain("Paid         +40.00");
  });

  it("is shown even when a rounding cancels it out", () => {
    const even = { ...base, paidAmount: 0.02, roundingAmount: 0.02 };
    const text = exportText(even, computeInvoice(even));
    expect(text).toMatch(/Paid\s+-0\.02/);
    expect(text).toMatch(/Rounding\s+\+0\.02/);
  });
});

describe("the label column never glues onto its value", () => {
  it("keeps a space after the widest label", () => {
    // "Direct debit" is exactly as wide as the column; a pad alone would produce "Direct debitmandate".
    const dd: Invoice = {
      ...base,
      payment: { means: [{ code: "59" }], terms: [{ mandateReference: "M-1" }] },
    };
    const line = detailLines(dd, computeInvoice(dd)).find((l) => l.startsWith("Direct debit"));
    expect(line).toBe("Direct debit mandate M-1");
  });
});

describe("the totals are what the invoice states", () => {
  it("shows a Minimum invoice's stated totals, not 0.00 from lines it does not have", () => {
    const minimum: Invoice = {
      ...base,
      lines: [],
      totals: { taxBasisTotal: 198, taxTotal: 37.62, grandTotal: 235.62, duePayable: 235.62 },
    };
    const text = exportText(minimum, computeInvoice(minimum));
    expect(text).toMatch(/Total EUR\s+235\.62/);
  });

  it("shows a line's stated net, not our arithmetic from its price", () => {
    const stated: Invoice = {
      ...base,
      lines: [{ ...base.lines[0]!, totals: { net: 100.02 } }],
      totals: { grandTotal: 120 },
    };
    const text = exportText(stated, computeInvoice(stated));
    expect(text).toMatch(/L\s+100\.02\n/);
    expect(text).toMatch(/Total EUR\s+120\.00/);
  });
});

describe("an invoice without lines (Minimum)", () => {
  it("shows the totals it states and n/a for the rest, never a computed 0.00", () => {
    const minimum: Invoice = { ...base, lines: [], totals: { grandTotal: 119, duePayable: 119 } };
    const text = exportText(minimum, computeInvoice(minimum));
    expect(text).toMatch(/Net\s+n\/a/);
    expect(text).toMatch(/VAT\s+n\/a/);
    expect(text).toMatch(/Total EUR\s+119\.00/);
  });
});

describe("a total the invoice neither states nor lets us compute", () => {
  // An Extended group line carries no VAT; without stated totals there is nothing to show.
  const unknown: Invoice = { ...base, lines: [{ name: "Group", netUnitPrice: 100 }] };

  it("is n/a in the text, never 0.00", () => {
    expect(() => computeInvoice(unknown)).toThrow();
    const text = exportText(unknown, undefined);
    expect(text).toMatch(/Total EUR\s+n\/a/);
    expect(text).not.toContain("0.00");
  });

  it("is null in JSON, not 0", () => {
    expect(JSON.parse(exportJson(unknown, undefined)).totals).toMatchObject({
      net: null,
      vat: null,
      gross: null,
      due: null,
    });
  });
});

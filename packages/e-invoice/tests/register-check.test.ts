import { describe, it, expect } from "vitest";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";
import { computeInvoice } from "../src/compute.ts";
import { en16931Problems, xrechnungProblems } from "../src/profile-check.ts";
import { readInvoice } from "../src/read/read-invoice.ts";
import { NotInProfileError } from "../src/register-check.ts";
import type { Invoice } from "../src/invoice.ts";
import { hardInvoice } from "./support/hard-numbers.ts";
import { maximalInvoice } from "./support/maximal.ts";
import { rc1Migrated } from "./support/rc1-migrated.ts";

// What EN 16931 can hold and requires comes from the EN 16931 schema and the register, not from
// rules written by hand: a Factur-X Extended field, a list past its maximum, a required term missing.

const write = (invoice: Invoice) => toCII(invoice, computeInvoice(invoice));
const refusal = (invoice: Invoice) => {
  try {
    write(invoice);
  } catch (e) {
    return e;
  }
};

describe("what EN 16931 cannot hold is refused by name", () => {
  it("a Factur-X Extended field: the payee of one set of payment terms", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      payment: {
        ...hardInvoice.payment,
        terms: [{ dueDate: "2026-10-01", payee: { name: "Factor" } }],
      },
    };
    const error = refusal(invoice);
    expect(error).toBeInstanceOf(NotInProfileError);
    expect((error as Error).message).toMatch(
      /payment\.terms\[0\]\.payee\.name .* is Factur-X Extended/,
    );
    expect(() => toUBL(invoice, computeInvoice(invoice))).toThrow(NotInProfileError);
    expect(en16931Problems(invoice).join("\n")).toContain("payment.terms[0].payee.name");
  });

  it("a list longer than EN 16931 allows: a second seller contact", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      seller: { ...hardInvoice.seller, contacts: [{ name: "A" }, { name: "B" }] },
    };
    expect((refusal(invoice) as Error).message).toContain(
      "seller.contacts has more entries than EN 16931 allows: 1",
    );
  });

  it("names every field at once, so one run shows them all", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      seller: { ...hardInvoice.seller, contacts: [{ name: "A" }, { name: "B" }] },
      payment: { ...hardInvoice.payment, terms: [{ payee: { name: "Factor" } }] },
    };
    expect((refusal(invoice) as NotInProfileError).problems).toHaveLength(2);
  });
});

describe("a VAT group a received invoice states", () => {
  it("is refused when it carries Extended figures, and written when it does not", async () => {
    const read = (await readInvoice(write(hardInvoice))).invoice;
    expect(() => write(read)).not.toThrow();
    const groups = read.totals!.vatBreakdown!.map((g) => ({ ...g, lineTotal: 1 }));
    const stated: Invoice = { ...read, totals: { ...read.totals, vatBreakdown: groups } };
    expect((refusal(stated) as Error).message).toContain(
      "totals.vatBreakdown[0].lineTotal (BT-X-262",
    );
  });
});

describe("the pre-flight answers in sentences, never with an exception", () => {
  it("a price base that is nothing at ten decimals", () => {
    const line = { ...hardInvoice.lines[0]!, priceBaseQuantity: 1e-11 };
    const invoice: Invoice = { ...hardInvoice, lines: [line] };
    expect(en16931Problems(invoice)).toEqual([
      "lines[0].priceBaseQuantity 1e-11 is 0 at 10 decimals - a price cannot be per nothing.",
    ]);
    expect(() => write(invoice)).toThrow(/a price cannot be per nothing/);
    const stated: Invoice = { ...invoice, lines: [{ ...line, totals: { net: 10 } }] };
    expect(() => write(stated)).toThrow(/a price cannot be per nothing/);
    expect(() =>
      write({ ...hardInvoice, lines: [{ ...line, priceBaseQuantity: 1e-10 }] }),
    ).not.toThrow();
  });

  it("two lines with one id", () => {
    const line = hardInvoice.lines[0]!;
    const invoice: Invoice = {
      ...hardInvoice,
      lines: [
        { ...line, id: "1" },
        { ...line, id: "1" },
      ],
    };
    expect(en16931Problems(invoice)).toEqual([expect.stringMatching(/lines\[1\] has the id "1"/)]);
    expect(xrechnungProblems(invoice)[0]).toMatch(/lines\[1\] has the id "1"/);
  });
});

describe("what EN 16931 requires is named before the file exists", () => {
  it("the scheme of an electronic address (BT-34-1, BR-62)", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      seller: { ...hardInvoice.seller, electronicAddress: { id: "rechnung@muster.de" } },
    };
    const problems = en16931Problems(invoice);
    expect(problems).toContain(
      "seller.electronicAddress.scheme is missing - EN 16931 requires it (BT-34-1 Scheme identifier).",
    );
    expect(xrechnungProblems(invoice).join("\n")).toContain("BT-34-1");
  });
});

describe("an invoice EN 16931 can hold passes untouched", () => {
  it.each([
    ["the maximal invoice", maximalInvoice],
    ["the hard numbers", hardInvoice],
    ["an rc.1 invoice moved as the table says", rc1Migrated],
  ] as const)("%s", (_name, invoice) => {
    expect(() => write(invoice)).not.toThrow();
    expect(en16931Problems(invoice)).toEqual([]);
  });
});

describe("the reader names what EN 16931 requires and the file lacks", () => {
  it("the amount due (BT-115)", async () => {
    const xml = write(hardInvoice).replace(
      /<ram:DuePayableAmount>[^<]*<\/ram:DuePayableAmount>/,
      "",
    );
    const read = await readInvoice(xml);
    const missing = read.warnings.filter((w) => w.code === "missing-term");
    expect(missing.map((w) => w.path)).toEqual(["totals.duePayable"]);
    expect(missing[0]?.message).toContain("BT-115");
  });

  it("a line allowance with no amount (BT-136)", async () => {
    const xml = write(hardInvoice).replace(
      /(<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false<\/udt:Indicator><\/ram:ChargeIndicator>(?:(?!<\/ram:SpecifiedTradeAllowanceCharge>).)*?)<ram:ActualAmount>[^<]*<\/ram:ActualAmount>/s,
      "$1",
    );
    expect(xml).not.toBe(write(hardInvoice));
    const read = await readInvoice(xml);
    const missing = read.warnings.filter((w) => w.code === "missing-term").map((w) => w.message);
    expect(missing).toEqual([
      "lines[2].allowancesCharges[0].amount is missing - EN 16931 requires it (BT-136 Invoice line allowance amount).",
    ]);
  });
});

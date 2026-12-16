import { describe, it, expect } from "vitest";
import { toDecimalString as text } from "@jasy/decy";
import { cents } from "../src/money.ts";
import type { CashDiscount, Invoice } from "../src/invoice.ts";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";
import { computeInvoice } from "../src/compute.ts";
import { resolveDiscounts, paymentTermsText, unfoldSkonto } from "../src/skonto.ts";
import { readInvoice } from "../src/read/read-invoice.ts";
import { en16931Problems } from "../src/profile-check.ts";
import { defaultInvoiceTemplate } from "../src/template.ts";
import { resolveLabels, makeFormatters } from "../src/i18n.ts";
import { printedText } from "./support/printed.ts";

/**
 * Skonto is the gap that could produce a WRONG invoice, so these tests are about more than the
 * string format: that the discount never touches the totals, that both syntaxes say the same thing,
 * that the paper shows what the XML says, and that the old workaround is now named as a mistake.
 */

const base: Invoice = {
  number: "RE-2026-100",
  issueDate: "2026-09-09",
  currency: "EUR",
  seller: {
    name: "Muster GmbH",
    vatId: "DE123456789",
    address: { city: "Berlin", postCode: "10115", country: "DE" },
  },
  buyer: { name: "Kunde AG", address: { city: "München", postCode: "80331", country: "DE" } },
  lines: [
    {
      name: "Wartung",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 1000,
      vat: { category: "S", ratePercent: 19 },
    },
  ],
  payment: {
    means: [{ code: "58", account: { iban: "DE02120300000000202051" } }],
    terms: [{ description: "Zahlbar innerhalb 30 Tagen netto." }],
  },
};

const withSkonto = (...discounts: CashDiscount[]): Invoice => ({
  ...base,
  payment: { ...base.payment, terms: [{ ...base.payment!.terms![0], cashDiscounts: discounts }] },
});
const discountsOf = (invoice: Invoice) => invoice.payment!.terms![0]!.cashDiscounts;

describe("the numbers", () => {
  it("defaults the base to the gross total, not the net", () => {
    const invoice = withSkonto({ days: 14, percent: 2 });
    const gross = computeInvoice(invoice).grandTotal; // 1000 + 19 % = 1190
    const [d] = resolveDiscounts(discountsOf(invoice), invoice.issueDate, gross);
    expect(text(d!.baseAmount)).toBe("1190.00");
    expect(text(d!.discountAmount)).toBe("23.80");
    expect(text(d!.discountedTotal)).toBe("1166.20");
  });

  it("counts the deadline from the issue date", () => {
    const [d] = resolveDiscounts([{ days: 14, percent: 2 }], "2026-09-09", cents(100));
    expect(d!.deadline).toBe("2026-09-23");
  });

  it("crosses a month and a leap day without drifting", () => {
    expect(
      resolveDiscounts([{ days: 30, percent: 1 }], "2026-12-20", cents(100))[0]!.deadline,
    ).toBe("2027-01-19");
    expect(resolveDiscounts([{ days: 1, percent: 1 }], "2028-02-28", cents(100))[0]!.deadline).toBe(
      "2028-02-29",
    );
  });

  it("NEVER changes the invoice totals - that is the whole reason it is not an allowance", () => {
    const plain = computeInvoice(base);
    const skonto = computeInvoice(withSkonto({ days: 14, percent: 2 }));
    expect(skonto.grandTotal).toEqual(plain.grandTotal);
    expect(skonto.duePayable).toEqual(plain.duePayable);
    expect(skonto.taxBasisTotal).toEqual(plain.taxBasisTotal);
  });
});

describe("the BT-20 payload", () => {
  it("appends the structured line beneath the human terms", () => {
    const text = paymentTermsText("Zahlbar in 30 Tagen.", [{ days: 14, percent: 2 }]);
    expect(text).toBe("Zahlbar in 30 Tagen.\n#SKONTO#TAGE=14#PROZENT=2.00#\n");
  });

  it("passes BR-DE-18 exactly as the XRechnung schematron states it", () => {
    // Ported from XRechnung-CII-validation.sch 2.6.0: every '#' line matches the regex, and the
    // text after the last '#...#' token starts with a line break.
    const XR_SKONTO =
      /(^|\r?\n)#(SKONTO)#TAGE=([0-9]+#PROZENT=[0-9]+\.[0-9]{2})(#BASISBETRAG=-?[0-9]+\.[0-9]{2})?#$/;
    for (const terms of ["Zahlbar in 30 Tagen.", undefined]) {
      const text = paymentTermsText(terms, [
        { days: 14, percent: 2 },
        { days: 30, percent: 1.5, baseAmount: 500 },
      ])!;
      const skontoLines = text.split(/\r?\n/).filter((l) => l.trim().startsWith("#"));
      expect(skontoLines).toHaveLength(2);
      for (const l of skontoLines) expect(l.trim()).toMatch(XR_SKONTO);
      expect(text.split(/#.+#/).pop()).toMatch(/^\s*\n/);
    }
  });

  it("writes BASISBETRAG only when the user gave one", () => {
    const text = paymentTermsText(undefined, [
      { days: 14, percent: 2 },
      { days: 30, percent: 1.5, baseAmount: 500 },
    ]);
    expect(text).toBe(
      "#SKONTO#TAGE=14#PROZENT=2.00#\n#SKONTO#TAGE=30#PROZENT=1.50#BASISBETRAG=500.00#\n",
    );
  });

  it("always writes two decimals, because a machine reads this", () => {
    const text = paymentTermsText(undefined, [{ days: 7, percent: 3 }]);
    expect(text).toContain("PROZENT=3.00#");
  });

  it("leaves the terms untouched when there is no discount, so old output stays byte-identical", () => {
    expect(paymentTermsText("Nur Text.", undefined)).toBe("Nur Text.");
    expect(paymentTermsText("Nur Text.", [])).toBe("Nur Text.");
    expect(paymentTermsText(undefined, undefined)).toBeUndefined();
  });
});

describe("both syntaxes carry it, and say the same thing", () => {
  const invoice = withSkonto({ days: 14, percent: 2 });
  const computed = computeInvoice(invoice);

  it("CII puts it in ram:Description", () => {
    expect(toCII(invoice, computed)).toContain("#SKONTO#TAGE=14#PROZENT=2.00#");
  });

  it("UBL puts it in cbc:Note", () => {
    expect(toUBL(invoice, computed)).toContain("#SKONTO#TAGE=14#PROZENT=2.00#");
  });

  it("and neither reports a lower payable amount", () => {
    expect(toCII(invoice, computed)).toContain(
      "<ram:DuePayableAmount>1190.00</ram:DuePayableAmount>",
    );
  });
});

describe("the paper says what the XML says", () => {
  it("prints the percentage, the deadline and what it saves", async () => {
    const invoice = withSkonto({ days: 14, percent: 2 });
    const text = (
      await printedText(
        defaultInvoiceTemplate(
          invoice,
          computeInvoice(invoice),
          resolveLabels("de"),
          makeFormatters("de", "EUR"),
        ),
      )
    ).join("\n");
    expect(text).toContain("Skonto");
    expect(text).toMatch(/23\.09\.2026/);
    expect(text).toMatch(/1\.166,20/);
  });
});

describe("the workaround is named as a mistake", () => {
  it("refuses an allowance whose reason says Skonto", () => {
    const problems = en16931Problems({
      ...base,
      allowancesCharges: [
        {
          isCharge: false,
          amount: 23.8,
          vat: { category: "S", ratePercent: 19 },
          reason: "2% Skonto",
        },
      ],
    });
    expect(problems.join(" ")).toContain("cashDiscounts");
  });

  it("says nothing about a real, unconditional discount", () => {
    const problems = en16931Problems({
      ...base,
      allowancesCharges: [
        {
          isCharge: false,
          amount: 50,
          vat: { category: "S", ratePercent: 19 },
          reason: "Treuerabatt",
        },
      ],
    });
    expect(problems).toEqual([]);
  });

  it("rejects a discount that cannot exist", () => {
    expect(en16931Problems(withSkonto({ days: 14, percent: 0 })).join(" ")).toContain("percent");
    expect(en16931Problems(withSkonto({ days: -1, percent: 2 })).join(" ")).toContain("days");
  });
});

describe("read back out of the payment terms", () => {
  it("turns each Skonto line into a tier and keeps the human text", () => {
    const tiers = [
      { days: 14, percent: 2 },
      { days: 30, percent: 1.5, baseAmount: 500 },
    ];
    const text = paymentTermsText("Zahlbar in 30 Tagen.", tiers);
    expect(unfoldSkonto({ description: text })).toEqual({
      description: "Zahlbar in 30 Tagen.",
      cashDiscounts: tiers,
    });
  });

  it("reads a foreign layout: Skonto first, CRLF, the human text after", () => {
    const text = "#SKONTO#TAGE=10#PROZENT=3.00#\r\nZahlbar sofort.\r\n";
    expect(unfoldSkonto({ description: text, dueDate: "2026-01-31" })).toEqual({
      description: "Zahlbar sofort.",
      dueDate: "2026-01-31",
      cashDiscounts: [{ days: 10, percent: 3 }],
    });
  });

  it("leaves a line whose days are no deadline as text", () => {
    const text = "#SKONTO#TAGE=100000000#PROZENT=2.00#";
    expect(unfoldSkonto({ description: text })).toEqual({ description: text });
  });

  it("writes only as many days as it reads back", () => {
    expect(
      unfoldSkonto({ description: paymentTermsText(undefined, [{ days: 99_999, percent: 2 }]) }),
    ).toMatchObject({ cashDiscounts: [{ days: 99_999, percent: 2 }] });
    expect(() => paymentTermsText(undefined, [{ days: 100_000, percent: 2 }])).toThrow(
      /up to 99999/,
    );
    expect(() => paymentTermsText(undefined, [{ days: 1.5, percent: 2 }])).toThrow(/whole number/);
  });

  it("refuses a rate finer than the two decimals the line holds", () => {
    expect(() => paymentTermsText(undefined, [{ days: 14, percent: 2.004 }])).toThrow(
      /two decimals/,
    );
    expect(paymentTermsText(undefined, [{ days: 14, percent: 2.5 }])).toContain("PROZENT=2.50#");
  });

  it("leaves terms without a Skonto line alone, and a line it cannot read in the text", () => {
    const odd = { description: "#SKONTO#TAGE=zehn#PROZENT=3.00#" };
    expect(unfoldSkonto(odd)).toBe(odd);
    expect(unfoldSkonto({ description: "Netto 30 Tage." })).toEqual({
      description: "Netto 30 Tage.",
    });
  });

  it.each([
    ["CII", toCII],
    ["UBL", toUBL],
  ] as const)("comes back from %s as the tiers it was written as", async (_syntax, write) => {
    const invoice = withSkonto({ days: 14, percent: 2 }, { days: 30, percent: 1, baseAmount: 500 });
    const read = await readInvoice(write(invoice, computeInvoice(invoice)));
    expect(read.invoice.payment?.terms?.[0]?.cashDiscounts).toEqual([
      { days: 14, percent: 2 },
      { days: 30, percent: 1, baseAmount: 500 },
    ]);
    expect(read.invoice.payment?.terms?.[0]?.description).not.toContain("#SKONTO#");
  });
});

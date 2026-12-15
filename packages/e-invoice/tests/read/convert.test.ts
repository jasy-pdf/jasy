import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { toCII } from "../../src/cii.ts";
import { toUBL } from "../../src/ubl.ts";
import { computeInvoice } from "../../src/compute.ts";
import { readInvoice } from "../../src/read/read-invoice.ts";
import type { Invoice } from "../../src/invoice.ts";
import { hardInvoice } from "../support/hard-numbers.ts";
import { add, fromNumber, toDecimalString, type Decimal } from "@jasy/decy";

// A received invoice is what it states. Converted to the other syntax - or drawn - it bills exactly
// that, even where its figures are a cent off our own arithmetic (a valid KoSIT sample is).

/**
 * The hard invoice as another tool wrote it: the first line net a cent above price x quantity, and
 * the first VAT group's tax a cent above its rate.
 */
function statedByOthers(): Invoice {
  const c = computeInvoice(hardInvoice);
  const n = (d: Decimal, plus = 0) => Number(toDecimalString(add(d, fromNumber(plus))));
  return {
    ...hardInvoice,
    lines: hardInvoice.lines.map((l, i) => ({
      ...l,
      totals: { net: n(c.lineNets[i]!, i === 0 ? 0.01 : 0) },
    })),
    totals: {
      lineTotal: n(c.lineTotal, 0.01),
      allowanceTotal: n(c.allowanceTotal),
      taxBasisTotal: n(c.taxBasisTotal, 0.01),
      taxTotal: n(c.taxTotal, 0.01),
      grandTotal: n(c.grandTotal, 0.02),
      duePayable: n(c.duePayable, 0.02),
      vatBreakdown: c.vatBreakdown.map((g) => ({
        category: g.category,
        ratePercent: g.ratePercent,
        taxableAmount: n(g.taxableAmount, g === c.vatBreakdown[0] ? 0.01 : 0),
        taxAmount: n(g.taxAmount, g === c.vatBreakdown[0] ? 0.01 : 0),
      })),
    },
  };
}

const figures = (inv: Invoice) => ({
  totals: inv.totals,
  nets: inv.lines.map((l) => l.totals?.net),
});

describe("a read invoice keeps the figures it states", () => {
  it.each([
    ["CII -> UBL", toCII, toUBL],
    ["UBL -> CII", toUBL, toCII],
  ] as const)("%s", async (_way, from, to) => {
    const source = (await readInvoice(from(statedByOthers(), computeInvoice(statedByOthers()))))
      .invoice;
    const converted = (await readInvoice(to(source, computeInvoice(source)))).invoice;
    expect(figures(converted)).toEqual(figures(source));
    // Written as stated in the first place, not only kept on the way over.
    expect(figures(source)).toEqual(figures(statedByOthers()));
  });

  const kosit =
    "../../../../claude-data/kosit-testsuite/suite/instances/technical-cases/cius/01.06_minimal_test_uncefact.xml";
  it.runIf(existsSync(new URL(kosit, import.meta.url)))(
    "KoSIT 01.06 bills 4743.75 in UBL too",
    async () => {
      const source = (await readInvoice(readFileSync(new URL(kosit, import.meta.url)))).invoice;
      const converted = (await readInvoice(toUBL(source, computeInvoice(source), "xrechnung")))
        .invoice;
      expect(converted.totals?.duePayable).toBe(4743.75);
      expect(figures(converted)).toEqual(figures(source));
    },
  );
});

describe("what one syntax has and the other has not", () => {
  it("drops UBL's card network in CII, which has no element for it, and keeps the card", async () => {
    const invoice: Invoice = {
      ...hardInvoice,
      payment: {
        means: [{ code: "48", card: { number: "1234", holder: "E. Muster", network: "VISA" } }],
      },
    };
    const source = (await readInvoice(toUBL(invoice, computeInvoice(invoice)))).invoice;
    expect(source.payment?.means?.[0]?.card?.network).toBe("VISA");
    const cii = (await readInvoice(toCII(source, computeInvoice(source)))).invoice;
    expect(cii.payment?.means?.[0]?.card).toEqual({ number: "1234", holder: "E. Muster" });
  });

  it("names the way out for what only UBL can hold", () => {
    const invoice: Invoice = {
      ...hardInvoice,
      thirdPartyPayments: [{ type: "Gutschein", amount: 5, description: "Voucher" }],
    };
    expect(() => toCII(invoice, computeInvoice(invoice))).toThrow(/Write the invoice as UBL/);
  });
});

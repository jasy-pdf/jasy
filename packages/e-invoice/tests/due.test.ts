import { describe, it, expect } from "vitest";
import { paymentDue } from "../src/due.ts";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";
import { computeInvoice } from "../src/compute.ts";
import { readInvoice } from "../src/read/read-invoice.ts";
import type { Invoice } from "../src/invoice.ts";
import { maximalInvoice } from "./support/maximal.ts";
import { hardInvoice } from "./support/hard-numbers.ts";

// The figures are the ones the paper of the maximal invoice prints: due 377.38 after 100.00 paid,
// Skonto 2 % of 477.35 = 9.55 and 1 % of its own base 500.00 = 5.00.

describe("what the payer needs, in one place", () => {
  it("gathers amount, date, payee, accounts, reference, direct debit and Skonto", () => {
    expect(paymentDue(maximalInvoice)).toEqual({
      amount: 377.38,
      currency: "EUR",
      dueDate: "2026-09-08",
      payee: "MARK-PAYEE",
      accounts: [
        { iban: "MARK-IBAN", name: "MARK-ACCOUNTNAME", bic: "MARK-BIC" },
        { accountNumber: "MARK-ACCOUNTNO" },
      ],
      reference: "MARK-PAYREF",
      directDebit: {
        mandateReference: "MARK-MANDATE",
        creditorId: "MARK-CREDITORID",
        debitedIban: "MARK-DEBITEDIBAN",
      },
      cashDiscounts: [
        { percent: 2, deadline: "2026-09-08", discount: 9.55, amount: 367.83 },
        { percent: 1, deadline: "2026-09-24", discount: 5, amount: 372.38 },
      ],
    });
  });

  it("pays the seller when there is no payee, and leaves out what is not there", () => {
    const plain: Invoice = { ...hardInvoice, payee: undefined, payment: undefined };
    const due = paymentDue(plain);
    expect(due.payee).toBe(hardInvoice.seller.name);
    expect(due).not.toHaveProperty("dueDate");
    expect(due).not.toHaveProperty("directDebit");
    expect(due.accounts).toEqual([]);
    expect(due.cashDiscounts).toEqual([]);
  });

  it("takes the amount the invoice states over our arithmetic", () => {
    const stated: Invoice = { ...hardInvoice, totals: { grandTotal: 100, duePayable: 99.99 } };
    expect(paymentDue(stated).amount).toBe(99.99);
  });

  it.each([
    ["CII", toCII],
    ["UBL", toUBL],
  ] as const)("comes with every invoice read from %s", async (_syntax, write) => {
    const read = await readInvoice(write(maximalInvoice, computeInvoice(maximalInvoice)));
    expect(read.due?.amount).toBe(377.38);
    expect(read.due?.cashDiscounts.map((d) => d.amount)).toEqual([367.83, 372.38]);
  });
});

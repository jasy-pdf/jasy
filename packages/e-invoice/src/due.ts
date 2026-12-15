// What the payer needs from an invoice, in one place: how much, by when, to whom, into which
// account, with which reference - and how much less when paid early. Read off the model as it is
// STATED; the model keeps each of these where the standard puts it, spread over five groups.

import { subtract, toDecimalString, type Decimal } from "@jasy/decy";
import { computeInvoice } from "./compute.ts";
import type { Invoice, IsoDate, PayeeAccount } from "./invoice.ts";
import { cents } from "./money.ts";
import { resolveDiscounts } from "./skonto.ts";

export interface PaymentDue {
  /** The amount due for payment (BT-115). */
  amount: number;
  currency: string;
  /** The first due date of the payment terms (BT-9). */
  dueDate?: IsoDate;
  /** Who is paid: the payee (BT-59), else the seller (BT-27). */
  payee: string;
  /** The accounts to pay into (BG-17), in the invoice's order. */
  accounts: PayeeAccount[];
  /** What to put on the transfer (BT-83). */
  reference?: string;
  /** The amount is collected from the payer's account, not transferred (BG-19). */
  directDebit?: { mandateReference?: string; creditorId?: string; debitedIban?: string };
  /** Skonto: paid by `deadline`, `amount` is due instead. Earliest first. */
  cashDiscounts: { percent: number; deadline: IsoDate; discount: number; amount: number }[];
}

/** UNTDID 4461: SEPA direct debit and direct debit. */
const DIRECT_DEBIT = new Set(["49", "59"]);

const number = (value: Decimal) => Number(toDecimalString(value));

export function paymentDue(invoice: Invoice): PaymentDue {
  const stated = invoice.totals;
  const computed = () => computeInvoice(invoice);
  const amount = cents(stated?.duePayable ?? computed().duePayable);
  const grand = cents(stated?.grandTotal ?? computed().grandTotal);
  const payment = invoice.payment;
  const means = payment?.means ?? [];
  const terms = payment?.terms ?? [];

  const mandateReference = terms.find((t) => t.mandateReference)?.mandateReference;
  const debitedIban = means.find((m) => m.debitedAccount)?.debitedAccount?.iban;
  const collected = means.some((m) => DIRECT_DEBIT.has(m.code)) || mandateReference !== undefined;

  return {
    amount: number(amount),
    currency: invoice.currency,
    ...optional("dueDate", terms.find((t) => t.dueDate)?.dueDate),
    payee: invoice.payee?.name ?? invoice.seller.name,
    accounts: means.flatMap((m) => (m.account ? [m.account] : [])),
    ...optional("reference", payment?.reference),
    ...(collected
      ? {
          directDebit: {
            ...optional("mandateReference", mandateReference),
            ...optional("creditorId", payment?.creditorId),
            ...optional("debitedIban", debitedIban),
          },
        }
      : {}),
    cashDiscounts: terms
      .flatMap((t) => resolveDiscounts(t.cashDiscounts, invoice.issueDate, grand))
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .map((d) => ({
        percent: d.percent,
        deadline: d.deadline,
        discount: number(d.discountAmount),
        amount: number(subtract(amount, d.discountAmount)),
      })),
  };
}

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };

import {
  equals,
  fromNumber,
  percentageOf,
  round,
  subtract,
  toDecimalString,
  type Decimal,
} from "@jasy/decy";
import type { CashDiscount, Invoice, IsoDate, PaymentTerms } from "./invoice.ts";
import { cents, MODE, precise } from "./money.ts";

// Skonto (early-payment discount) - the ONE place it is turned into numbers and into text.
//
// It is NOT an allowance. EN 16931 has no business term for it: a discount that only applies if the
// buyer pays early cannot reduce the invoice total, because at the time of issue nobody knows whether
// it will be taken. So it belongs in the payment terms, BT-20, and XRechnung fixes the wording so a
// machine can read it back out of the free text:
//
//   #SKONTO#TAGE=14#PROZENT=2.00#
//   #SKONTO#TAGE=30#PROZENT=1.00#BASISBETRAG=1000.00#
//
// One line per tier, appended after any human-readable terms. Modelling Skonto as a document-level
// allowance instead - the obvious workaround while this was missing - produces a schema-valid but
// FALSE invoice, because the amount is deducted immediately. `profile-check.ts` looks for that.

/** A discount with its amounts and deadline worked out. */
export interface ResolvedDiscount {
  days: number;
  percent: number;
  /** The amount the percentage applies to (BASISBETRAG). */
  baseAmount: Decimal;
  /** What the buyer saves by paying in time. */
  discountAmount: Decimal;
  /** What is left to pay when the discount is taken. */
  discountedTotal: Decimal;
  /** Last day the discount applies: issue date + `days`. */
  deadline: IsoDate;
}

/** `issueDate` plus `days`, in UTC so the result never depends on the machine's zone. */
function addDays(issueDate: IsoDate, days: number): IsoDate {
  const ms = Date.parse(`${issueDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return issueDate;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Work out what each discount is worth. `grossTotal` is BT-112 (the total including VAT) - the base
 * German practice calculates Skonto on, and the default when a discount names no `baseAmount`.
 */
export function resolveDiscounts(
  discounts: CashDiscount[] | undefined,
  issueDate: IsoDate,
  grossTotal: Decimal,
): ResolvedDiscount[] {
  return (discounts ?? []).map((d) => {
    const baseAmount = cents(d.baseAmount ?? grossTotal);
    const discountAmount = cents(percentageOf(baseAmount, precise(d.percent)));
    return {
      days: d.days,
      percent: d.percent,
      baseAmount,
      discountAmount,
      discountedTotal: subtract(baseAmount, discountAmount),
      deadline: addDays(issueDate, d.days),
    };
  });
}

/** Fixed two decimals with a dot, whatever the locale - this string is read by machines. */
const decimal2 = (value: Decimal) => toDecimalString(round(value, { scale: 2, mode: MODE }));

/**
 * The structured line XRechnung reads Skonto out of. `BASISBETRAG` is written whenever the user gave
 * one explicitly; left off it defaults to the payable amount on the reader's side too.
 */
/** Five digits of days, 273 years: what the reader takes as a tier. */
const MAX_DAYS = 99_999;

export function skontoLine(d: CashDiscount): string {
  // The line holds two decimals; a finer rate would bill one discount and state another.
  if (!equals(round(fromNumber(d.percent), { scale: 2, mode: MODE }), fromNumber(d.percent))) {
    throw new Error(`Skonto ${d.percent} % has more than the two decimals XRechnung writes.`);
  }
  if (!Number.isInteger(d.days) || d.days < 0 || d.days > MAX_DAYS) {
    throw new Error(`Skonto within ${d.days} days: a whole number of days up to ${MAX_DAYS}.`);
  }
  const base = d.baseAmount === undefined ? "" : `BASISBETRAG=${decimal2(cents(d.baseAmount))}#`;
  return `#SKONTO#TAGE=${d.days}#PROZENT=${decimal2(fromNumber(d.percent))}#${base}`;
}

/**
 * The complete BT-20 payload: the human terms, then one machine-readable line per discount.
 *
 * With no discounts this returns `terms` unchanged - including `undefined` - so an invoice that does
 * not use Skonto produces byte-identical output to before this existed.
 */
export function paymentTermsText(
  terms: string | undefined,
  discounts: CashDiscount[] | undefined,
): string | undefined {
  if (!discounts?.length) return terms;
  // Every Skonto line ENDS with a line break, the last one too - XRechnung rejects it otherwise (BR-DE-18).
  return [terms, ...discounts.map(skontoLine)].filter(Boolean).join("\n") + "\n";
}

// Written and read alike: a longer number of days is no deadline and stays text.
const SKONTO_LINE =
  /^\s*#SKONTO#TAGE=(\d{1,5})#PROZENT=(\d+(?:\.\d+)?)#(?:BASISBETRAG=(-?\d+(?:\.\d+)?)#)?\s*$/;

/** The invoice as the syntaxes carry it: each Skonto tier a line of its payment terms' text. */
export function foldSkonto(invoice: Invoice): Invoice {
  const terms = invoice.payment?.terms;
  if (!terms?.some((t) => t.cashDiscounts)) return invoice;
  return {
    ...invoice,
    payment: {
      ...invoice.payment,
      terms: terms.map(({ cashDiscounts, ...rest }) => {
        const description = paymentTermsText(rest.description, cashDiscounts);
        return description === undefined ? rest : { ...rest, description };
      }),
    },
  };
}

/** The reverse of `foldSkonto`: the Skonto lines out of the text, as tiers. Other text stays. */
export function unfoldSkonto(terms: PaymentTerms): PaymentTerms {
  const lines = terms.description?.split(/\r?\n/) ?? [];
  const cashDiscounts: CashDiscount[] = [];
  const text = lines.filter((line) => {
    const m = SKONTO_LINE.exec(line);
    if (!m) return true;
    cashDiscounts.push({
      days: Number(m[1]),
      percent: Number(m[2]),
      ...(m[3] === undefined ? {} : { baseAmount: Number(m[3]) }),
    });
    return false;
  });
  if (!cashDiscounts.length) return terms;
  const rest = { ...terms };
  delete rest.description;
  // Only the line breaks the Skonto lines leave behind; the human text keeps its own spacing.
  const description = text.join("\n").replace(/^(\r?\n)+|(\r?\n)+$/g, "");
  return { ...rest, ...(description ? { description } : {}), cashDiscounts };
}

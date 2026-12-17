import {
  add,
  divide,
  isZero,
  multiply,
  negate,
  percentageOf,
  subtract,
  sum,
  type Decimal,
} from "@jasy/decy";
import { acAmount } from "./allowance.ts";
import { billed, lineTree, parentCycle, type LineTree } from "./line-kind.ts";
import { refuseRc1Fields } from "./migration.ts";
import { cents, MODE, PRECISION, precise, unitPrice } from "./money.ts";
import type {
  Invoice,
  InvoiceLine,
  LineAllowanceCharge,
  LineVat,
  VatCategory,
  VatExemptionReason,
} from "./invoice.ts";

// Derives every monetary amount of an invoice from its inputs, so the EN-16931 total/VAT checks
// (BR-CO-*) hold by construction. Exact decimals throughout (see `money.ts`); EN 16931 rounds in
// two places only - each line net (BT-131) and each VAT group's tax (BT-117) - and every total is
// an exact sum of those.
//
// What the invoice STATES is taken as stated and only the rest derived: a received invoice bills
// what it says, converted or drawn, even a cent off our arithmetic. One we write states nothing.

/** One VAT breakdown group (BG-23), keyed by category + rate. */
export interface VatBreakdownEntry {
  category: VatCategory; // BT-118
  ratePercent: number; // BT-119 (0 for untaxed categories)
  taxableAmount: Decimal; // BT-116
  taxAmount: Decimal; // BT-117
  exemption?: VatExemptionReason; // BT-120 / BT-121
}

/** All amounts derived from an `Invoice` - what the CII emitter writes for BG-22 / BG-23 / BT-131. */
export interface ComputedInvoice {
  lineNets: Decimal[]; // BT-131 per line (parallel to invoice.lines)
  lineTotal: Decimal; // BT-106  sum of line nets
  allowanceTotal: Decimal; // BT-107  sum of document allowances
  chargeTotal: Decimal; // BT-108  sum of document charges
  taxBasisTotal: Decimal; // BT-109  = lineTotal - allowanceTotal + chargeTotal
  taxTotal: Decimal; // BT-110  sum of VAT group tax amounts
  grandTotal: Decimal; // BT-112  = taxBasisTotal + taxTotal
  paidAmount: Decimal; // BT-113
  roundingAmount: Decimal; // BT-114  the deliberate cent, 0 when nobody asked for one
  duePayable: Decimal; // BT-115  = grandTotal - paidAmount + roundingAmount
  vatBreakdown: VatBreakdownEntry[]; // BG-23
}

/** An allowance/charge with its sign: what it does to the amount it sits on. */
const signed = (ac: LineAllowanceCharge): Decimal =>
  ac.isCharge ? acAmount(ac) : negate(acAmount(ac));

/** A line with what its net amount is computed from. */
export type PricedLine = InvoiceLine & { quantity: number; netUnitPrice: number; vat: LineVat };

/**
 * The line as `computeInvoice` needs it. A file read from Minimum or Basic WL may lack these, an
 * invoice to write may not; the pre-flight names the gap before anything is written.
 */
export function priced(line: InvoiceLine, index: number): PricedLine {
  const missing = [
    line.quantity === undefined && "quantity (BT-129)",
    line.netUnitPrice === undefined && "netUnitPrice (BT-146)",
    line.vat === undefined && "vat (BG-30)",
  ].filter(Boolean);
  if (missing.length) throw new Error(`lines[${index}] has no ${missing.join(", ")}.`);
  return line as PricedLine;
}

/**
 * Net amount of one line (BT-131): quantity x (price / base quantity) + charges - allowances,
 * rounded ONCE. Multiplying the adjustments by the base quantity keeps the division last.
 */
function lineNet(line: PricedLine, index: number): Decimal {
  const base = priceBase(line, index);
  const gross = multiply(precise(line.quantity), unitPrice(line.netUnitPrice));
  const adjustment = sum((line.allowancesCharges ?? []).map(signed));
  return divide(add(gross, multiply(adjustment, base)), base, { scale: 2, mode: MODE });
}

/** The quantity the price is per (BT-149), 1 when none is given - never one that is 0 when written. */
function priceBase(line: InvoiceLine, index: number): Decimal {
  const base = precise(
    line.priceBaseQuantity && line.priceBaseQuantity > 0 ? line.priceBaseQuantity : 1,
  );
  if (isZero(base)) {
    throw new Error(
      `lines[${index}].priceBaseQuantity ${line.priceBaseQuantity} is 0 at ${PRECISION} decimals - a price cannot be per nothing.`,
    );
  }
  return base;
}

const vatKey = (category: VatCategory, rate: number) => `${category}@${rate}`;

/** The stated amount, or the derived one when nothing is stated. */
const asStated = (value: number | undefined, derive: () => Decimal): Decimal =>
  value === undefined ? derive() : cents(value);

export function computeInvoice(invoice: Invoice): ComputedInvoice {
  // Every write path computes first: an rc.1 invoice is named here, field by field, not crashed on.
  refuseRc1Fields(invoice);
  const stated = invoice.totals;
  const tree = lineTree(invoice.lines);
  const lineNets = netsOf(invoice.lines, tree);
  const lineTotal = asStated(stated?.lineTotal, () =>
    cents(sum(lineNets.filter((_, i) => billed(tree.kinds[i])))),
  );

  const docAC = invoice.allowancesCharges ?? [];
  const allowanceTotal = asStated(stated?.allowanceTotal, () =>
    cents(sum(docAC.filter((a) => !a.isCharge).map(acAmount))),
  );
  // A logistics service charge (BG-X-42, Extended) is a document level charge with a name of its own.
  const chargeTotal = asStated(stated?.chargeTotal, () =>
    cents(
      sum([
        ...docAC.filter((a) => a.isCharge).map(acAmount),
        ...(invoice.logisticsCharges ?? []).map((l) => cents(l.amount)),
      ]),
    ),
  );
  const vatBreakdown = stated?.vatBreakdown?.length
    ? stated.vatBreakdown.map((g): VatBreakdownEntry => {
        const exemption = invoice.vatExemptionReasons?.[g.category];
        return {
          category: g.category,
          ratePercent: g.ratePercent ?? 0,
          taxableAmount: cents(g.taxableAmount),
          taxAmount: cents(g.taxAmount),
          ...(exemption ? { exemption } : {}),
        };
      })
    : vatGroups(invoice, lineNets, tree.kinds);

  const taxBasisTotal = asStated(stated?.taxBasisTotal, () =>
    add(subtract(lineTotal, allowanceTotal), chargeTotal),
  );
  const taxTotal = asStated(stated?.taxTotal, () =>
    cents(sum(vatBreakdown.map((g) => g.taxAmount))),
  );
  const grandTotal = asStated(stated?.grandTotal, () => add(taxBasisTotal, taxTotal));
  const paidAmount = cents(invoice.paidAmount ?? 0);
  // BT-114 is ADDED, per EN 16931: it moves the PAYABLE, not the invoice total. The CII XSD puts
  // the element before the grand total, which reads as though it moved that instead - it does not.
  const roundingAmount = cents(invoice.roundingAmount ?? 0);
  const duePayable = asStated(stated?.duePayable, () =>
    add(subtract(grandTotal, paidAmount), roundingAmount),
  );

  return {
    lineNets,
    lineTotal,
    allowanceTotal,
    chargeTotal,
    taxBasisTotal,
    taxTotal,
    grandTotal,
    paidAmount,
    roundingAmount,
    duePayable,
    vatBreakdown,
  };
}

/**
 * Every line's net (BT-131), in order. A group's is the sum of the lines below it (BR-FXEXT-08), an
 * information line's what it is priced at, else 0 - neither is billed. A stated net is taken as stated.
 */
function netsOf(lines: readonly InvoiceLine[], tree: LineTree): Decimal[] {
  const nets: Decimal[] = [];
  const open = new Set<number>();
  const net = (i: number): Decimal => {
    if (nets[i]) return nets[i]!;
    if (open.has(i)) throw new Error(parentCycle(lines) ?? `lines[${i}] is inside its own group.`);
    open.add(i);
    const line = lines[i]!;
    // Every line, a stated net or not: its price base is written either way.
    priceBase(line, i);
    const kind = tree.kinds[i];
    nets[i] = asStated(line.totals?.net, () => {
      if (kind === "GROUP") {
        const below = tree.children[i]!.filter((c) => tree.kinds[c] !== "INFORMATION");
        return cents(sum(below.map(net)));
      }
      if (kind === "INFORMATION") {
        return line.quantity === undefined || line.netUnitPrice === undefined
          ? cents(0)
          : lineNet(line as PricedLine, i);
      }
      return lineNet(priced(line, i), i);
    });
    open.delete(i);
    return nets[i]!;
  };
  return lines.map((_, i) => net(i));
}

/** BG-23 derived: the billed line nets and document allowances and charges, by category and rate. */
function vatGroups(
  invoice: Invoice,
  lineNets: Decimal[],
  kinds: (string | undefined)[],
): VatBreakdownEntry[] {
  const docAC = invoice.allowancesCharges ?? [];

  // BG-23: group by (category, rate). Taxable = matching line nets +- matching document-level
  // allowances/charges, each already to the cent, so the sum is exact.
  const groups = new Map<
    string,
    { category: VatCategory; ratePercent: number; parts: Decimal[] }
  >();
  const groupFor = (category: VatCategory, rate: number) => {
    const key = vatKey(category, rate);
    let group = groups.get(key);
    if (!group) {
      group = { category, ratePercent: rate, parts: [] };
      groups.set(key, group);
    }
    return group;
  };
  invoice.lines.forEach((line, i) => {
    if (!billed(kinds[i])) return;
    if (!line.vat) throw new Error(`lines[${i}] has no vat (BG-30).`);
    groupFor(line.vat.category, line.vat.ratePercent ?? 0).parts.push(lineNets[i]!);
  });
  docAC.forEach((ac) => {
    groupFor(ac.vat.category, ac.vat.ratePercent ?? 0).parts.push(signed(ac));
  });
  invoice.logisticsCharges?.forEach((l) => {
    groupFor(l.vat.category, l.vat.ratePercent ?? 0).parts.push(cents(l.amount));
  });

  return [...groups.values()].map((g) => {
    const taxableAmount = cents(sum(g.parts));
    const exemption = invoice.vatExemptionReasons?.[g.category];
    return {
      category: g.category,
      ratePercent: g.ratePercent,
      taxableAmount,
      taxAmount: cents(percentageOf(taxableAmount, precise(g.ratePercent))),
      ...(exemption ? { exemption } : {}),
    };
  });
}

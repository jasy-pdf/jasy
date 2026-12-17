import { equals, fromNumber, isZero, subtract, toDecimalString, type Decimal } from "@jasy/decy";
import { acAmount, hasPercentage } from "../allowance.ts";
import type { ComputedInvoice } from "../compute.ts";
import { billed, lineIds, lineTree, parentCycle } from "../line-kind.ts";
import { refuseRc1Fields } from "../migration.ts";
import { refuseOutsideProfile } from "../register-check.ts";
import type { GrossPrice, Invoice, LineAllowanceCharge, LineVat } from "../invoice.ts";

/** The profiles jasy writes. Factur-X Extended is CII only. */
export type CiiProfile = "en16931" | "xrechnung" | "extended";

/** Specification identifier (BT-24) per profile: plain EN 16931, the German XRechnung 3.0 CIUS, Factur-X Extended. */
export const GUIDELINE: Record<CiiProfile, string> = {
  en16931: "urn:cen.eu:en16931:2017",
  xrechnung: "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0",
  extended: "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended",
};

/** Business process (BT-23) - the Peppol billing process; XRechnung requires it. */
export const BUSINESS_PROCESS = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

/** The model holds numbers; an amount a double cannot carry to the cent is refused, never rounded. */
function number(value: Decimal): number {
  const text = toDecimalString(value);
  const result = Number(text);
  if (!equals(fromNumber(result), value)) {
    throw new RangeError(`${text} cannot be held exactly as a number; split the invoice.`);
  }
  return result;
}

/** An allowance/charge with its amount, and its rate only together with the base it applies to. */
function stated<T extends LineAllowanceCharge>(ac: T): T {
  const { baseAmount, percent, ...rest } = ac;
  return {
    ...rest,
    amount: number(acAmount(ac)),
    ...(hasPercentage(ac) ? { baseAmount, percent } : {}),
  } as T;
}

/**
 * A gross price states its discount to the net price (BT-147); UBL holds the gross only as its base.
 * Derived only when both prices are per the same quantity - across bases it would be a guess.
 */
function withDiscount(gross: GrossPrice, line: Invoice["lines"][number], i: number): GrossPrice {
  const net = line.netUnitPrice;
  if (gross.allowancesCharges?.length || net === undefined) return gross;
  const netBase = line.priceBaseQuantity ?? 1;
  const grossBase = gross.baseQuantity?.value ?? netBase;
  if (grossBase !== netBase) {
    throw new Error(
      `lines[${i}]: the gross price is per ${grossBase}, the net price per ${netBase}; state the discount (grossPrice.allowancesCharges).`,
    );
  }
  const discount = number(subtract(fromNumber(gross.amount), fromNumber(net)));
  return { ...gross, allowancesCharges: [{ isCharge: false, amount: discount }] };
}

const priced = (line: Invoice["lines"][number]) =>
  line.quantity !== undefined && line.netUnitPrice !== undefined;

/**
 * A rate is written for every category but O: "not subject to VAT" carries NO rate on a line, an
 * allowance or a charge (BR-O-05/06/07), where every other untaxed category states 0.
 */
function rated(vat: LineVat): LineVat {
  if (vat.category !== "O") return { ...vat, ratePercent: vat.ratePercent ?? 0 };
  const unrated = { ...vat };
  delete unrated.ratePercent;
  return unrated;
}

/**
 * The invoice as it is written: the input plus everything derived from it - line ids and net
 * amounts, every total, the VAT breakdown, the Skonto lines of BT-20, the defaults the profile
 * asks for. Both syntaxes and the paper write this, so none of them derives a figure of its own.
 * What the profile cannot hold (a Factur-X Extended field in EN 16931, a list past its maximum) is
 * refused here.
 */
export function complete(
  invoice: Invoice,
  computed: ComputedInvoice,
  profile: CiiProfile,
): Invoice {
  const done = derived(invoice, computed, profile);
  refuseOutsideProfile(done, profile);
  return done;
}

/** `complete` without the refusal - what the pre-flight judges. */
export function derived(invoice: Invoice, computed: ComputedInvoice, profile: CiiProfile): Invoice {
  refuseRc1Fields(invoice); // the computed figures may come from another object

  const charges = invoice.allowancesCharges?.filter((a) => a.isCharge) ?? [];
  const allowances = invoice.allowancesCharges?.filter((a) => !a.isCharge) ?? [];
  const { paidAmount, roundingAmount, ...input } = invoice;
  const payment = invoice.payment;
  void paidAmount;
  void roundingAmount;

  const ids = lineIds(invoice.lines);
  const seen = new Set<string>();
  const twice = ids.findIndex((id) => seen.size === seen.add(id).size);
  if (twice !== -1) {
    throw new Error(
      `lines[${twice}] has the id "${ids[twice]}" of an earlier line; give every line its own id.`,
    );
  }
  const orphan = invoice.lines.findIndex((l) => l.parentId !== undefined && !seen.has(l.parentId));
  if (orphan !== -1) {
    throw new Error(
      `lines[${orphan}].parentId "${invoice.lines[orphan]!.parentId}" names no line - a sub line belongs to a line of this invoice (BR-FXEXT-11).`,
    );
  }
  const cycle = parentCycle(invoice.lines);
  if (cycle) throw new Error(cycle);
  const { kinds, children } = lineTree(invoice.lines);
  // A billed line bills its own price: a billed line anywhere below it would be charged again.
  const billedBelow = (i: number): number | undefined => {
    for (const c of children[i]!) {
      const found = billed(kinds[c]) ? c : billedBelow(c);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const twiceBilled = kinds.findIndex((k, i) => billed(k) && billedBelow(i) !== undefined);
  if (twiceBilled !== -1) {
    const below = billedBelow(twiceBilled);
    throw new Error(
      `lines[${twiceBilled}] is billed (${kinds[twiceBilled] ?? "DETAIL"}) and so is lines[${below}] below it - make lines[${twiceBilled}] a GROUP, or the lines below it INFORMATION.`,
    );
  }
  const statedGroups = invoice.totals?.vatBreakdown?.length ? invoice.totals.vatBreakdown : [];

  return {
    ...input,
    type: invoice.type ?? 380, // BT-3: a commercial invoice unless it says otherwise
    ...(profile === "xrechnung" && !invoice.businessProcess
      ? { businessProcess: BUSINESS_PROCESS }
      : {}),
    // CII requires a project name (BT-11-0); without one the reference stands in. UBL has no name.
    ...(invoice.project && invoice.project.name === undefined
      ? { project: { ...invoice.project, name: invoice.project.id } }
      : {}),
    lines: invoice.lines.map((line, i) => ({
      ...line,
      id: ids[i]!,
      ...(kinds[i] ? { statusReasonCode: kinds[i] } : {}),
      ...(line.priceBaseQuantity !== undefined && !line.priceBaseUnit
        ? { priceBaseUnit: line.unit }
        : {}),
      ...(line.vat ? { vat: rated(line.vat) } : {}),
      ...(line.allowancesCharges ? { allowancesCharges: line.allowancesCharges.map(stated) } : {}),
      ...(line.grossPrice ? { grossPrice: withDiscount(line.grossPrice, line, i) } : {}),
      // An information line priced at nothing states no net rather than a 0 nobody billed.
      ...(kinds[i] === "INFORMATION" && line.totals?.net === undefined && !priced(line)
        ? {}
        : { totals: { ...line.totals, net: number(computed.lineNets[i]!) } }),
    })),
    ...(invoice.allowancesCharges
      ? {
          allowancesCharges: invoice.allowancesCharges.map((ac) =>
            stated({ ...ac, vat: rated(ac.vat) }),
          ),
        }
      : {}),
    payment: {
      ...payment,
      // BT-83 belongs to a payment means: the invoice number, unless the seller asks for another.
      ...(payment?.means?.length ? { reference: payment.reference ?? invoice.number } : {}),
    },
    ...(isZero(computed.paidAmount) ? {} : { paidAmount: number(computed.paidAmount) }),
    ...(isZero(computed.roundingAmount) ? {} : { roundingAmount: number(computed.roundingAmount) }),
    totals: {
      lineTotal: number(computed.lineTotal),
      // Written when there are entries, or when the file states it (a summary without its entries).
      ...(charges.length ||
      invoice.logisticsCharges?.length ||
      invoice.totals?.chargeTotal !== undefined
        ? { chargeTotal: number(computed.chargeTotal) }
        : {}),
      ...(allowances.length || invoice.totals?.allowanceTotal !== undefined
        ? { allowanceTotal: number(computed.allowanceTotal) }
        : {}),
      taxBasisTotal: number(computed.taxBasisTotal),
      taxTotal: number(computed.taxTotal),
      grandTotal: number(computed.grandTotal),
      duePayable: number(computed.duePayable),
      // A stated group keeps its Extended figures; computeInvoice reads only what it adds up.
      vatBreakdown: computed.vatBreakdown.map((group, j) => ({
        ...statedGroups[j],
        taxAmount: number(group.taxAmount),
        taxableAmount: number(group.taxableAmount),
        category: group.category,
        ratePercent: group.ratePercent,
      })),
    },
  };
}

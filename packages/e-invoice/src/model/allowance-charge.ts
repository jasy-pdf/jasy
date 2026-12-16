// Allowances and charges on three levels: the document (BG-20/21), the line (BG-27/28) and the
// unit price (BT-147). The amount is what counts; the base and percentage say how it was reached.

import type { Quantity } from "./common.ts";
import type { LineVat, VatExemptionReason } from "./tax.ts";

/** What an allowance or charge carries on every level. */
interface AllowanceChargeCommon {
  /** `true` = charge (adds), `false` = allowance (subtracts). */
  isCharge: boolean;
  reason?: string;
  /** Coded reason: UNTDID 5189 for an allowance, UNTDID 7161 for a charge, or a non-VAT tax code. */
  reasonCode?: string;
  /** The code list `reasonCode` comes from, when it is not the usual one (a non-VAT tax code). */
  reasonCodeList?: string;
  /** The amount including VAT (Extended). */
  grandTotal?: number;
}

/** Stated as an amount; base and percentage may come with it and are then shown. */
interface ByAmount {
  amount: number;
  baseAmount?: number;
  percent?: number;
}

/** Stated as a percentage of a base; the amount is derived, so "10 %" survives into XML and paper. */
interface ByPercent {
  amount?: number;
  baseAmount: number;
  /** e.g. `10` for 10 %. */
  percent: number;
}

/** A document-level allowance (BG-20) or charge (BG-21). It needs the VAT it falls under. */
export type AllowanceCharge = AllowanceChargeCommon &
  (ByAmount | ByPercent) & {
    vat: LineVat;
    /** Why its VAT category carries no tax (EN 16931 revision, Extended). */
    vatExemption?: VatExemptionReason;
    /** The order allowances and charges were applied in (Extended). */
    sequence?: number;
    /** A quantity the allowance or charge is based on (Extended). */
    baseQuantity?: Quantity;
  };

/** A line allowance (BG-27) or charge (BG-28). It has no VAT of its own: the line's applies. */
export type LineAllowanceCharge = AllowanceChargeCommon & (ByAmount | ByPercent);

/**
 * An allowance or charge on the unit price: the discount from the gross to the net price (BT-147),
 * or, in Extended, any further price charge.
 */
export type PriceAllowanceCharge = AllowanceChargeCommon & (ByAmount | ByPercent);

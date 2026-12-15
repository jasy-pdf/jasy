// VAT as the invoice states it: per line, per allowance or charge, per breakdown group.

/** VAT category (UNTDID 5305, the subset EN 16931 binds). */
export type VatCategory =
  | "S" // Standard rate
  | "Z" // Zero rated goods
  | "E" // Exempt from VAT
  | "AE" // VAT reverse charge
  | "K" // Intra-community supply
  | "G" // Export outside the EU
  | "O" // Services outside scope of tax
  | "L" // Canary Islands general indirect tax
  | "M"; // Tax for production, services and importation in Ceuta and Melilla

/** A VAT category and, for the taxed categories, its rate. */
export interface LineVat {
  category: VatCategory;
  /** The rate in percent, e.g. `19`. Omit for Z/E/AE/K/G/O. */
  ratePercent?: number;
}

/** Why a category carries no tax: text, a VATEX code, or both. */
export interface VatExemptionReason {
  text?: string;
  /** VATEX code list, e.g. `"VATEX-EU-AE"`. */
  code?: string;
}

/**
 * A tax applied to a line, a price or an advance payment beyond the line's VAT (Extended). Every field
 * is optional because each place that carries one asks for a different subset.
 */
export interface TradeTax {
  /** The type of tax; `"VAT"` for value added tax. */
  typeCode?: string;
  category?: VatCategory;
  ratePercent?: number;
  /** The tax amount. */
  amount?: number;
  /** The amount including the tax. */
  grandTotal?: number;
  exemption?: VatExemptionReason;
  /** When the tax becomes due (UNTDID 2475). */
  dueDateTypeCode?: string;
}

/** One group of the VAT breakdown (BG-23) as a file states it. Exemption reasons and the tax point date are on the invoice. */
export interface VatBreakdown extends LineVat {
  /** Taxable amount of the group (BT-116). */
  taxableAmount: number;
  /** Tax amount of the group (BT-117). */
  taxAmount: number;
  /** The line total of the group (Extended). */
  lineTotal?: number;
  /** The allowances and charges of the group (Extended). */
  allowanceChargeTotal?: number;
  /** Taxable amount plus tax (Extended). */
  grandTotal?: number;
}

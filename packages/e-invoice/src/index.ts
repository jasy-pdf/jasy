// @jasy/e-invoice - ZUGFeRD / Factur-X / XRechnung (EN-16931) on top of the @jasy/pdf renderer.
// The invoice data model, the CII XML generator, the PDF/A-3 assembly and the (pluggable)
// validation live here, NOT in the layout core.

export * from "./invoice.ts";
export { computeInvoice } from "./compute.ts";
export { readInvoice } from "./read/read-invoice.ts";
export { paymentDue } from "./due.ts";
export { MOVED_IN_RC2, Rc1InvoiceError, rc1Fields } from "./migration.ts";
export { NotInProfileError } from "./register-check.ts";
export type { RegisterProblem } from "./register-check.ts";
export type { MovedField } from "./migration.ts";
export type { PaymentDue } from "./due.ts";
export type { ReadInvoiceResult } from "./read/read-invoice.ts";
export type { InvoiceProfile, InvoiceSyntax } from "./read/detect.ts";
export type { ReadExtra, ReadWarning, ReadWarningCode } from "./read/warnings.ts";
export {
  InvoiceReadError,
  NotAnInvoiceError,
  UnsupportedInvoiceError,
  XmlSyntaxError,
} from "./read/errors.ts";
export type { ComputedInvoice, VatBreakdownEntry } from "./compute.ts";
export { toCII } from "./cii.ts";
export { toUBL } from "./ubl.ts";
export type { CiiProfile } from "./cii.ts";
export { en16931Problems, xrechnungProblems } from "./profile-check.ts";
// The single sources of two derived figures - exported so a reader (the CLI) shows the same numbers
// the paper does, instead of recomputing them a second way.
export { resolveDiscounts } from "./skonto.ts";
export type { ResolvedDiscount } from "./skonto.ts";
export { acAmount, hasPercentage } from "./allowance.ts";
// Every amount is an exact decimal (`@jasy/decy`). `cents` and `unitPrice` are the rounding the
// invoice itself uses, so a caller printing a stated amount prints what the XML says.
export { cents, unitPrice } from "./money.ts";
export { toDecimalString, type Decimal } from "@jasy/decy";
export { bundledFonts } from "./fonts.ts";
export { facturxXmp } from "./xmp.ts";
export type { XmpOptions } from "./xmp.ts";
export { renderZugferd } from "./render.ts";
export type { RenderZugferdOptions, ZugferdResult } from "./render.ts";
export { defaultInvoiceTemplate } from "./template.ts";
export { resolveLabels, makeFormatters } from "./i18n.ts";
export type { Locale, InvoiceLabels, Formatters } from "./i18n.ts";

/** ZUGFeRD / Factur-X conformance profiles, in rising order of data completeness. */
export type ZugferdProfile = "minimum" | "basic" | "en16931" | "extended" | "xrechnung";

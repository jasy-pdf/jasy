import type { ComputedInvoice } from "./compute.ts";
import type { Invoice } from "./invoice.ts";
import { writeCii } from "./write/cii.ts";
import { complete, GUIDELINE, type CiiProfile } from "./write/complete.ts";

export { BUSINESS_PROCESS, GUIDELINE, type CiiProfile } from "./write/complete.ts";

/** The invoice as UN/CEFACT Cross Industry Invoice XML (Factur-X / ZUGFeRD, XRechnung CII). */
export function toCII(
  invoice: Invoice,
  computed: ComputedInvoice,
  profile: CiiProfile = "en16931",
): string {
  // XRechnung reads CII against D16B, where InvoiceReferencedDocument occurs once; Factur-X (since 1.08) widened
  // it to any number. Dropping the rest would hide a correction's originals, so refuse instead.
  const preceding = invoice.precedingInvoices?.length ?? 0;
  if (profile === "xrechnung" && preceding > 1) {
    throw new Error(
      `XRechnung in CII holds one preceding invoice (BG-3), this invoice names ${preceding}. ` +
        "Write it as UBL (toUBL), which holds any number, or name one.",
    );
  }
  return writeCii(complete(invoice, computed, profile), GUIDELINE[profile]);
}

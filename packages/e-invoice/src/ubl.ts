import type { ComputedInvoice } from "./compute.ts";
import type { Invoice } from "./invoice.ts";
import { complete, GUIDELINE, type CiiProfile } from "./write/complete.ts";
import { writeUbl } from "./write/ubl.ts";

/** The invoice as an OASIS UBL 2.1 Invoice (EN 16931, XRechnung UBL). */
export function toUBL(
  invoice: Invoice,
  computed: ComputedInvoice,
  profile: CiiProfile = "en16931",
): string {
  if (profile === "extended") {
    throw new Error(
      "Factur-X Extended is a CII profile - UBL has no Extended; write it with toCII.",
    );
  }
  return writeUbl(complete(invoice, computed, profile), GUIDELINE[profile]);
}

import type { InvoiceProfile } from "@jasy/e-invoice";

// What an e-invoice is, in one line a human reads: "ZUGFeRD · EN 16931 (CII)". The reading itself is
// @jasy/e-invoice's; this only names what it found.

export type Syntax = "CII" | "UBL" | "unknown";

export interface InvoiceMeta {
  syntax: Syntax;
  profile: InvoiceProfile;
  /** The specification identifier (BT-24) as written. */
  guideline: string | null;
}

const PROFILE_NAMES: Record<InvoiceProfile, string> = {
  minimum: "Minimum",
  "basic-wl": "Basic WL",
  basic: "Basic",
  en16931: "EN 16931",
  extended: "Extended",
  xrechnung: "XRechnung",
  "xrechnung-extension": "XRechnung Extension",
  peppol: "Peppol BIS Billing",
  unknown: "unknown profile",
};

/** A short human label, e.g. "ZUGFeRD · EN 16931 (CII)", "EN 16931 (UBL)" or "XRechnung (CII)". */
export function describeInvoice(meta: InvoiceMeta): string {
  if (meta.syntax === "unknown") return "not an e-invoice";
  // ZUGFeRD / Factur-X is the CII ladder; a bare EN 16931 UBL is Peppol territory, not ZUGFeRD.
  const ladder = ["minimum", "basic-wl", "basic", "en16931", "extended"].includes(meta.profile);
  const family = ladder && meta.syntax === "CII" ? "ZUGFeRD · " : "";
  return `${family}${PROFILE_NAMES[meta.profile]} (${meta.syntax})`;
}

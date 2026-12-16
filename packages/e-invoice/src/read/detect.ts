import { NotAnInvoiceError, UnsupportedInvoiceError } from "./errors.ts";
import { child, type XmlElement } from "./xml.ts";
import type { HybridMetadata } from "./source.ts";
import type { ReadWarning } from "./warnings.ts";

export const NS = {
  rsm: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
  ram: "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
  udt: "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100",
  qdt: "urn:un:unece:uncefact:data:standard:QualifiedDataType:100",
  ublInvoice: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  ublCreditNote: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
  cac: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
} as const;

const ZUGFERD_1_NS = "urn:ferd:CrossIndustryDocument:invoice:1p0";

/** The two syntaxes EN 16931 allows: UN/CEFACT CII and OASIS UBL. */
export type InvoiceSyntax = "cii" | "ubl";

/**
 * The profile a file declares in BT-24. The Factur-X / ZUGFeRD ladder (`minimum` … `extended`), the
 * German CIUS `xrechnung` and its extension, Peppol BIS Billing, or `unknown` for an identifier none
 * of them uses. `minimum` and `basic-wl` carry no invoice lines and are no e-invoice under German
 * VAT law (BR-HYBRID-DE-01/02); they are still read.
 */
export type InvoiceProfile =
  | "minimum"
  | "basic-wl"
  | "basic"
  | "en16931"
  | "extended"
  | "xrechnung"
  | "xrechnung-extension"
  | "peppol"
  | "unknown";

export interface DetectedInvoice {
  syntax: InvoiceSyntax;
  /** UBL has a separate credit note document; in CII a credit note is an invoice with type 381. */
  document: "invoice" | "credit-note";
  profile: InvoiceProfile;
  /** The version a CIUS states in its identifier, e.g. "3.0" for XRechnung 3.0. */
  profileVersion?: string;
  /** BT-24 as written, trimmed. */
  specification: string;
  root: XmlElement;
}

/** Tells the syntax, document and profile from the parsed root - or refuses with a named error. */
export function detect(
  root: XmlElement,
  xmp: HybridMetadata | undefined,
  warnings: ReadWarning[],
): DetectedInvoice {
  let syntax: InvoiceSyntax;
  let document: DetectedInvoice["document"] = "invoice";
  let specification: string | undefined;

  if (root.ns === NS.rsm && root.name === "CrossIndustryInvoice") {
    syntax = "cii";
    const context = child(root, NS.rsm, "ExchangedDocumentContext");
    const guideline = child(context, NS.ram, "GuidelineSpecifiedDocumentContextParameter");
    specification = child(guideline, NS.ram, "ID")?.text;
  } else if (
    (root.ns === NS.ublInvoice && root.name === "Invoice") ||
    (root.ns === NS.ublCreditNote && root.name === "CreditNote")
  ) {
    syntax = "ubl";
    if (root.name === "CreditNote") document = "credit-note";
    specification = child(root, NS.cbc, "CustomizationID")?.text;
  } else if (root.ns === ZUGFERD_1_NS) {
    throw new UnsupportedInvoiceError(
      "This is a ZUGFeRD 1.0 invoice. ZUGFeRD 1.0 has been superseded since 2019 and is not read; " +
        "ask the sender for ZUGFeRD 2.x or XRechnung.",
    );
  } else {
    const what = root.ns ? `{${root.ns}}${root.name}` : root.name;
    throw new NotAnInvoiceError(
      `The XML is no EN 16931 invoice: its root element is ${what}, ` +
        "neither a CII CrossIndustryInvoice nor a UBL Invoice or CreditNote.",
    );
  }

  const spec = (specification ?? "").trim();
  const { profile, version } = profileOf(spec);
  if (profile === "unknown") {
    warnings.push({
      code: "profile-unknown",
      message: spec
        ? `The specification identifier (BT-24) "${spec}" belongs to no known profile; read as EN 16931.`
        : "The file has no specification identifier (BT-24); read as EN 16931.",
      path:
        syntax === "cii"
          ? "/rsm:CrossIndustryInvoice/rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID"
          : `/${root.name}/cbc:CustomizationID`,
    });
  }
  checkConformanceLevel(xmp, profile, warnings);

  return {
    syntax,
    document,
    profile,
    ...(version ? { profileVersion: version } : {}),
    specification: spec,
    root,
  };
}

/**
 * Reads BT-24 by its structure, not from a fixed table, so a later version (XRechnung 3.1) is
 * recognized: `urn:cen.eu:en16931:2017` alone, or followed by `#compliant#<CIUS>` /
 * `#conformant#<extension>`; MINIMUM and BASIC WL stand outside EN 16931 with an identifier of
 * their own. The ZUGFeRD 2.0 identifiers (`urn:zugferd.de:2p0:…`) are read as their successors.
 */
export function profileOf(spec: string): { profile: InvoiceProfile; version?: string } {
  const factur =
    /(?:urn:)?(?:factur-x\.eu:1p0|zugferd\.de:2p\d):(minimum|basicwl|basic|extended)$/.exec(spec);
  if (factur) {
    const level = factur[1];
    return {
      profile: level === "basicwl" ? "basic-wl" : (level as "minimum" | "basic" | "extended"),
    };
  }

  const xrechnung =
    /urn:(?:xeinkauf\.de:kosit|xoev-de:kosit:standard):xrechnung_(\d+(?:\.\d+)*)/.exec(spec);
  if (xrechnung) {
    const extension = /#conformant#urn:xeinkauf\.de:kosit:extension:xrechnung/.test(spec);
    return { profile: extension ? "xrechnung-extension" : "xrechnung", version: xrechnung[1] };
  }

  const peppol = /urn:fdc:peppol\.eu:2017:poacc:billing:(\d+\.\d+)/.exec(spec);
  if (peppol) return { profile: "peppol", version: peppol[1] };

  if (spec === "urn:cen.eu:en16931:2017") return { profile: "en16931" };
  return { profile: "unknown" };
}

// The XMP conformance level each profile goes by; COMFORT is ZUGFeRD 1.0/2.0's name for EN 16931.
const LEVELS: Record<string, InvoiceProfile[]> = {
  MINIMUM: ["minimum"],
  "BASIC WL": ["basic-wl"],
  BASIC: ["basic"],
  "EN 16931": ["en16931"],
  COMFORT: ["en16931"],
  EXTENDED: ["extended"],
  XRECHNUNG: ["xrechnung", "xrechnung-extension"],
};

function checkConformanceLevel(
  xmp: HybridMetadata | undefined,
  profile: InvoiceProfile,
  warnings: ReadWarning[],
): void {
  const level = xmp?.conformanceLevel?.toUpperCase();
  if (!level || profile === "unknown") return;
  if (LEVELS[level]?.includes(profile)) return;
  warnings.push({
    code: "profile-mismatch",
    message: `The PDF declares the conformance level "${xmp!.conformanceLevel}", the XML the profile "${profile}". The XML wins.`,
  });
}

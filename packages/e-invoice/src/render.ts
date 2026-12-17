import * as fs from "fs";
import { pdfAttachments } from "./attachment.ts";
import * as path from "path";
import { fileURLToPath } from "node:url";
import { type PDFDocumentElement, renderToBytes } from "@jasy/pdf";
import { Invoice } from "./invoice.ts";
import { computeInvoice } from "./compute.ts";
import { CiiProfile, toCII } from "./cii.ts";
import { bundledFonts } from "./fonts.ts";
import { facturxXmp, hybridEnvelope } from "./xmp.ts";
import { defaultInvoiceTemplate } from "./template.ts";
import { InvoiceLabels, Locale, makeFormatters, resolveLabels } from "./i18n.ts";
import { en16931Problems, xrechnungProblems } from "./profile-check.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICC_PATH = path.resolve(__dirname, "..", "assets", "icc", "sRGB.icc");

export interface RenderZugferdOptions {
  /** A custom invoice layout (a `Document`). Omit to use the built-in default template. */
  pdf?: PDFDocumentElement;
  /** Language of the default template's labels + number/date formatting (default `"de"`). */
  locale?: Locale;
  /** Override individual labels (merged onto the locale preset), e.g. `{ vat: "Sales Tax" }`. */
  labels?: Partial<InvoiceLabels>;
  /** FlateDecode-compress the PDF streams (default true). */
  compress?: boolean;
  /** Conformance profile: `"en16931"` (ZUGFeRD, default), the stricter German B2G `"xrechnung"`, or
   *  Factur-X `"extended"` (group lines, logistics charges, every Extended field).
   *  `"xrechnung"` pre-checks the mandatory B2G fields and throws a clear error if any are missing. */
  profile?: CiiProfile;
}

export interface ZugferdResult {
  /** The ZUGFeRD PDF/A-3 bytes (the human-readable invoice + embedded XML). */
  bytes: Uint8Array;
  /** The generated EN-16931 CII XML (the embedded `factur-x.xml`, `xrechnung.xml` for XRechnung), for inspection. */
  xml: string;
  /**
   * Characters no embedded font could draw. They were removed rather than written as `.notdef`, which
   * PDF/A forbids - so the file stays conforming and the invoice still goes out. Show them to whoever
   * created the invoice ("✓ was removed - the font cannot draw it"); empty for almost every document.
   */
  droppedCharacters: string[];
}

/**
 * Produces a ZUGFeRD PDF/A-3 from an `Invoice`: computes the totals, emits the CII XML, renders the
 * visual PDF (the default template or `options.pdf`) with embedded fonts, and assembles the PDF/A-3
 * (embedded `factur-x.xml` or `xrechnung.xml`, Factur-X XMP, sRGB OutputIntent, version 1.7 + /ID). One data source →
 * XML and PDF stay in lockstep. Full PDF/A + EN-16931 conformance is verified by external validators
 * (veraPDF + KoSIT) in CI.
 */
export async function renderZugferd(
  invoice: Invoice,
  options: RenderZugferdOptions = {},
): Promise<ZugferdResult> {
  const profile = options.profile ?? "en16931";
  // Rules that hold in every profile (BR-AE-3 / BR-IC-3) - the official validator would reject the
  // file anyway, so failing here names the missing field instead of returning a rule id later.
  const universal = en16931Problems(invoice, profile === "extended" ? "extended" : "en16931");
  if (universal.length > 0 && profile !== "xrechnung") {
    const name = profile === "extended" ? "Factur-X Extended" : "EN 16931";
    throw new Error(`Invoice is not ${name}-ready:\n  - ${universal.join("\n  - ")}`);
  }
  if (profile === "xrechnung") {
    // Catch the missing B2G-mandatory fields here, with guidance - not as a cryptic Schematron reject.
    const problems = xrechnungProblems(invoice);
    if (problems.length > 0) {
      throw new Error(`Invoice is not XRechnung-ready:\n  - ${problems.join("\n  - ")}`);
    }
  }

  const computed = computeInvoice(invoice);
  const xml = toCII(invoice, computed, profile);

  const labels = resolveLabels(options.locale, options.labels);
  const fmt = makeFormatters(options.locale, invoice.currency);
  const doc = options.pdf ?? defaultInvoiceTemplate(invoice, computed, labels, fmt);

  // Characters no embedded font could draw. They are removed rather than emitted as `.notdef`, which
  // PDF/A forbids - so the file stays conforming, and the caller can SAY what went missing instead of
  // it vanishing into a server log. An invoice without a tick mark is usable; no invoice is not.
  let droppedCharacters: string[] = [];

  const envelope = hybridEnvelope(profile);
  const bytes = await renderToBytes(doc, {
    onMissingGlyphs: (characters) => (droppedCharacters = characters),
    // The standard-14 names render as embedded Liberation substitutes (PDF/A needs all fonts in);
    // standardFonts:false drops the non-embeddable standard-14 so only embedded fonts remain.
    fonts: bundledFonts(),
    standardFonts: false,
    compress: options.compress,
    attachments: [
      {
        name: envelope.documentFileName,
        data: Buffer.from(xml, "utf-8"),
        // Germany requires "Alternative" for every profile it accepts, France allows it (Factur-X 1.10, 5.3.1).
        relationship: "Alternative",
        mimeType: "text/xml",
      },
      // BG-24 files ride along as PDF/A-3 attachments too - inside the XML a machine finds them, here
      // a person does. "Supplement", not "Data": only the invoice XML is the invoice.
      ...pdfAttachments(invoice.supportingDocuments),
    ],
    xmp: facturxXmp({
      title: `Invoice ${invoice.number}`,
      author: invoice.seller.name,
      ...envelope,
    }),
    outputIntent: fs.readFileSync(ICC_PATH),
    pdfVersion: "1.7",
    documentId: true,
  });

  return { bytes, xml, droppedCharacters };
}

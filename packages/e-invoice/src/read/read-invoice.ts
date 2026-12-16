import { paymentDue, type PaymentDue } from "../due.ts";
import { unfoldSkonto } from "../skonto.ts";
import type { Invoice } from "../model/invoice.ts";
import { readCii } from "./cii.ts";
import { detect, type InvoiceProfile, type InvoiceSyntax } from "./detect.ts";
import { reportMissing } from "./missing.ts";
import { openSource } from "./source.ts";
import { readUbl } from "./ubl.ts";
import type { ReadExtra, ReadWarning } from "./warnings.ts";
import { parseXmlDocument } from "./xml.ts";

export interface ReadInvoiceResult {
  /**
   * Everything the file says, each term at its place in the model. A field EN 16931 requires may be
   * absent when the file lacks it (a Minimum invoice has no lines); `warnings` names each one.
   */
  invoice: Invoice;
  /**
   * How much, by when, to whom, into which account - gathered from the invoice. Absent only when
   * the file states no amount due and its lines do not give one either.
   */
  due?: PaymentDue;
  syntax: InvoiceSyntax;
  document: "invoice" | "credit-note";
  profile: InvoiceProfile;
  profileVersion?: string;
  /** The specification identifier (BT-24) as written. */
  specification: string;
  /** Where the XML came from: an embedded file of a PDF, or the XML itself. */
  container: "pdf" | "xml";
  /** The embedded file's name, for a PDF. */
  fileName?: string;
  /** The invoice XML as text. */
  xml: string;
  warnings: ReadWarning[];
  /** Values no standard gives a place in the model, kept with their path. */
  extras: ReadExtra[];
}

/**
 * Reads an e-invoice: a ZUGFeRD / Factur-X PDF, or the XML of any EN 16931 invoice in CII or UBL
 * (XRechnung, Peppol). Throws only when there is no invoice to read; everything else it noticed is in
 * `warnings`.
 */
export async function readInvoice(input: Uint8Array | string): Promise<ReadInvoiceResult> {
  const warnings: ReadWarning[] = [];
  const source = await openSource(input, warnings);
  const detected = detect(parseXmlDocument(source.xml), source.xmp, warnings);
  const read =
    detected.syntax === "cii" ? readCii(detected.root, warnings) : readUbl(detected.root, warnings);
  const terms = read.invoice.payment?.terms;
  if (terms) read.invoice.payment!.terms = terms.map(unfoldSkonto);
  reportMissing(read.invoice as unknown as Record<string, unknown>, warnings);
  // No lines is what a Minimum or Basic WL invoice says; an empty list says the same.
  read.invoice.lines ??= [];

  let due: PaymentDue | undefined;
  try {
    due = paymentDue(read.invoice);
  } catch {
    due = undefined;
  }

  return {
    invoice: read.invoice,
    ...(due ? { due } : {}),
    syntax: detected.syntax,
    document: detected.document,
    profile: detected.profile,
    ...(detected.profileVersion ? { profileVersion: detected.profileVersion } : {}),
    specification: detected.specification,
    container: source.container,
    ...(source.fileName ? { fileName: source.fileName } : {}),
    xml: source.xml,
    warnings,
    extras: read.extras,
  };
}

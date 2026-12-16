import { PdfDocument, PdfEncryptedError, readAttachments, type Attachment } from "@jasy/pdf/edit";
import { decodeXml } from "./decode.ts";
import { InvoiceReadError, NotAnInvoiceError } from "./errors.ts";
import { parseXmlDocument, type XmlElement } from "./xml.ts";
import type { ReadWarning } from "./warnings.ts";

/** Where the invoice XML came from, and what the PDF around it said. */
export interface InvoiceSource {
  /** The invoice XML as text. */
  xml: string;
  container: "pdf" | "xml";
  /** The embedded file's name, for a PDF. */
  fileName?: string;
  /** What the PDF's Factur-X / ZUGFeRD XMP declares, when it declares anything. */
  xmp?: HybridMetadata;
  /** Every file embedded in the PDF, the invoice XML included. */
  attachments: Attachment[];
}

export interface HybridMetadata {
  documentFileName?: string;
  documentType?: string;
  version?: string;
  conformanceLevel?: string;
}

// The XMP namespaces of Factur-X / ZUGFeRD 2.1+, ZUGFeRD 2.0 and ZUGFeRD 1.0.
const HYBRID_NS = [
  "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#",
  "urn:zugferd:pdfa:CrossIndustryDocument:invoice:1p0#",
  "urn:ferd:pdfa:CrossIndustryDocument:invoice:1p0#",
];

// The names the standards give the invoice XML, in the order a tie is broken.
const INVOICE_NAMES = [
  "factur-x.xml",
  "xrechnung.xml",
  "zugferd-invoice.xml",
  "ZUGFeRD-invoice.xml",
];

const isPdf = (bytes: Uint8Array): boolean => {
  // A PDF may carry junk before its header; readers look within the first KB.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  return head.includes("%PDF-");
};

/** Finds the invoice XML in a ZUGFeRD / Factur-X PDF, or takes XML as it is. */
export async function openSource(
  input: Uint8Array | string,
  warnings: ReadWarning[],
): Promise<InvoiceSource> {
  if (typeof input === "string") return { xml: input, container: "xml", attachments: [] };
  if (!isPdf(input)) return { xml: decodeXml(input), container: "xml", attachments: [] };

  let doc: PdfDocument;
  try {
    doc = await PdfDocument.open(input);
  } catch (error) {
    if (error instanceof PdfEncryptedError) {
      throw new InvoiceReadError(
        "The PDF is encrypted with a password. An e-invoice (PDF/A-3) is never encrypted.",
      );
    }
    throw error;
  }
  if (doc.isEncrypted) {
    warnings.push({
      code: "pdf-encrypted",
      message: "The PDF is encrypted, which PDF/A-3 forbids. It opened without a password.",
    });
  }

  const attachments = readAttachments(doc);
  const xmp = readHybridMetadata(doc);
  const picked = pickInvoiceFile(attachments, xmp, warnings);
  return {
    xml: decodeXml(picked.bytes()),
    container: "pdf",
    fileName: picked.name,
    xmp,
    attachments,
  };
}

function pickInvoiceFile(
  attachments: Attachment[],
  xmp: HybridMetadata | undefined,
  warnings: ReadWarning[],
): Attachment {
  const named = xmp?.documentFileName;
  if (named) {
    const byXmp = attachments.find((a) => a.name === named);
    if (byXmp) {
      warnAmbiguous(attachments, byXmp, warnings);
      return byXmp;
    }
    warnings.push({
      code: "xmp-file-missing",
      message: `The XMP names the invoice file "${named}", but the PDF does not contain it.`,
    });
  }

  for (const name of INVOICE_NAMES) {
    const hit = attachments.find((a) => a.name.toLowerCase() === name.toLowerCase());
    if (hit) {
      warnAmbiguous(attachments, hit, warnings);
      if (!named) {
        warnings.push({
          code: "invoice-file-guessed",
          message: `The PDF has no Factur-X XMP naming its invoice file; read "${hit.name}" by its name.`,
        });
      }
      return hit;
    }
  }

  const xmlFiles = attachments.filter((a) => /\.xml$/i.test(a.name));
  if (xmlFiles.length === 1) {
    warnings.push({
      code: "invoice-file-guessed",
      message: `No file carries a name the standard gives the invoice; read the only XML, "${xmlFiles[0]!.name}".`,
    });
    return xmlFiles[0]!;
  }
  const list = attachments.map((a) => `"${a.name}"`).join(", ");
  throw new NotAnInvoiceError(
    attachments.length === 0
      ? "The PDF carries no embedded files, so it is no ZUGFeRD / Factur-X invoice."
      : `None of the PDF's embedded files is an invoice XML: ${list}.`,
  );
}

function warnAmbiguous(
  attachments: Attachment[],
  chosen: Attachment,
  warnings: ReadWarning[],
): void {
  const rivals = attachments.filter(
    (a) => a !== chosen && INVOICE_NAMES.some((n) => n.toLowerCase() === a.name.toLowerCase()),
  );
  if (rivals.length === 0) return;
  warnings.push({
    code: "invoice-file-ambiguous",
    message: `The PDF carries ${rivals.length + 1} files named as the invoice; read "${chosen.name}", ignored ${rivals.map((a) => `"${a.name}"`).join(", ")}.`,
  });
}

/** The `fx:` properties of the XMP packet, as elements or as attributes - RDF allows both. */
function readHybridMetadata(doc: PdfDocument): HybridMetadata | undefined {
  const stream = doc.lookup(doc.catalog, "Metadata");
  if (!stream || typeof stream !== "object" || !("kind" in stream) || stream.kind !== "stream") {
    return undefined;
  }
  let root: XmlElement;
  try {
    root = parseXmlDocument(decodeXml(doc.streamData(stream)));
  } catch {
    return undefined; // a broken XMP packet does not stop us finding the invoice by its name
  }
  const found: HybridMetadata = {};
  const visit = (el: XmlElement): void => {
    for (const a of el.attributes) {
      if (HYBRID_NS.includes(a.ns)) assign(found, a.name, a.value);
    }
    if (HYBRID_NS.includes(el.ns) && el.children.length === 0) assign(found, el.name, el.text);
    el.children.forEach(visit);
  };
  visit(root);
  return Object.keys(found).length > 0 ? found : undefined;
}

function assign(target: HybridMetadata, name: string, raw: string): void {
  const value = raw.trim();
  if (name === "DocumentFileName") target.documentFileName = value;
  else if (name === "DocumentType") target.documentType = value;
  else if (name === "Version") target.version = value;
  else if (name === "ConformanceLevel") target.conformanceLevel = value;
}

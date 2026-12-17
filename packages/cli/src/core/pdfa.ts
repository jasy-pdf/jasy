// Structural PDF/A-3 + ZUGFeRD/Factur-X conformance checks - pure Node. This is NOT full ISO 19005-3
// validation (that's veraPDF, Java - offered as an optional adapter). It's the structural / metadata
// layer that actually trips e-invoice PDFs in practice: the rules our own writer satisfies, read
// backwards. Great as a regression guard for us and a fast local signal for foreign PDFs.
//
// Every check reads the PARSED document (`@jasy/pdf/edit`), never the raw bytes: a foreign PDF keeps
// its catalog, fonts and metadata compressed in object streams, where a text search finds nothing -
// and so found "missing" where all was there, and "clean" where JavaScript hid in a compressed object.

import { PdfDocument, type PdfDict, type PdfObject, type PdfStream } from "@jasy/pdf/edit";

export interface PdfaCheck {
  id: string;
  label: string;
  ok: boolean;
  detail?: string;
}

export interface PdfaReport {
  /** true when every structural check passed (NOT an ISO certification - see veraPDF for that). */
  ok: boolean;
  checks: PdfaCheck[];
}

/** The checks that read the document rather than its first bytes, in report order. */
const DOCUMENT_CHECKS: [string, string][] = [
  ["no-encrypt", "not encrypted"],
  ["no-javascript", "no JavaScript actions"],
  ["no-lzw", "no LZW compression"],
  ["file-id", "document /ID present"],
  ["xmp", "XMP metadata present"],
  ["pdfa-part", "declares PDF/A part 3"],
  ["pdfa-conformance", "PDF/A conformance level"],
  ["facturx-xmp", "Factur-X/ZUGFeRD XMP extension"],
  ["output-intent", "PDF/A OutputIntent (sRGB ICC)"],
  ["associated-file", "embedded XML as Associated File"],
  ["fonts-embedded", "all fonts embedded"],
];

/** The fonts that need a descriptor of their own to be embedded. */
const SIMPLE_FONTS = new Set(["Type1", "TrueType", "MMType1"]);

/** How the embedded invoice may relate to the PDF (Factur-X). */
const AF_RELATIONSHIPS = new Set(["Alternative", "Data", "Source"]);

/** `maxStreamSize`: the reader's ceiling for one inflated stream (the reader's default when omitted). */
export function checkPdfA3(pdf: Uint8Array, options: { maxStreamSize?: number } = {}): PdfaReport {
  const checks: PdfaCheck[] = [];
  const add = (id: string, label: string, ok: boolean, detail?: string): void => {
    checks.push({ id, label, ok, detail });
  };

  // The header and the binary marker are bytes before any object: read them as bytes.
  const head = Buffer.from(pdf.subarray(0, 64)).toString("latin1");
  const version = head.match(/^%PDF-(\d\.\d)/)?.[1];
  add("header", "PDF header & version", !!version, version ? `%PDF-${version}` : "missing");
  const second = head.slice(head.search(/\r\n|\r|\n/) + 1).replace(/^\n/, "");
  const binaryMarker =
    second.startsWith("%") && Array.from(second.slice(1, 5)).every((c) => c.charCodeAt(0) > 127);
  add("binary-marker", "binary marker comment", binaryMarker);

  let doc: PdfDocument;
  let catalog: PdfObject | undefined;
  try {
    doc = PdfDocument.load(pdf, options);
    catalog = doc.catalog;
  } catch (error) {
    // Not even the catalog reads: every check that needs the document fails, with the reason.
    const why = `PDF not readable: ${error instanceof Error ? error.message : String(error)}`;
    for (const [id, label] of DOCUMENT_CHECKS) add(id, label, false, why);
    return { ok: false, checks };
  }
  // Any dictionary value may be an indirect reference (`/Filter 12 0 R`): always followed.
  const entry = (o: PdfObject | undefined, key: string) => doc.resolve(dictOf(o)?.map.get(key));

  // An object that cannot be read (its object stream inflates past the ceiling) is not checked - so the
  // checks that need every object cannot pass, and the command still reports.
  let unreadable = 0;
  const objects = doc.objectNumbers().map((num) => {
    try {
      return doc.getObject(num);
    } catch {
      unreadable++;
      return undefined;
    }
  });
  const whole = unreadable === 0;
  const unread = whole ? undefined : `${unreadable} objects unreadable`;

  // forbidden in PDF/A - anywhere, compressed objects included
  add("no-encrypt", "not encrypted", !doc.isEncrypted);
  add(
    "no-javascript",
    "no JavaScript actions",
    whole && !objects.some((o) => hasJavaScript(o)),
    unread,
  );
  add(
    "no-lzw",
    "no LZW compression",
    whole && !objects.some((o) => isStream(o) && filters(doc, o).includes("LZWDecode")),
    unread,
  );

  // trailer /ID (required): two strings - in the trailer, or in the cross-reference stream's dictionary
  const id = doc.trailer.map.get("ID");
  add(
    "file-id",
    "document /ID present",
    Array.isArray(id) && id.length === 2 && id.every((part) => kindOf(part) === "string"),
  );

  // XMP metadata + PDF/A identification - the catalog's /Metadata stream, inflated
  const metadata = entry(catalog, "Metadata");
  const xmp = isStream(metadata) ? metadataText(doc, metadata) : "";
  add("xmp", "XMP metadata present", /<x:xmpmeta[\s\S]*<\/x:xmpmeta>/.test(xmp));
  // As an attribute (`pdfaid:part = '3'`, either quote) or an element (`<pdfaid:part> 3 </...>`).
  const part = xmp.match(/pdfaid:part\s*(?:=\s*["']|>)\s*(\d)/)?.[1];
  add("pdfa-part", "declares PDF/A part 3", part === "3", part ? `part ${part}` : "missing");
  const conformance = xmp.match(/pdfaid:conformance\s*(?:=\s*["']|>)\s*([ABU])/)?.[1];
  add(
    "pdfa-conformance",
    "PDF/A conformance level",
    !!conformance,
    conformance ? `level ${conformance}` : "missing",
  );

  // Factur-X / ZUGFeRD XMP extension schema (the e-invoice fingerprint)
  const fxFile =
    xmp.match(/DocumentFileName(?:>|="|=')\s*([^<"'\s]+\.xml)/i)?.[1] ??
    (/DocumentFileName/i.test(xmp) ? "?" : undefined);
  add(
    "facturx-xmp",
    "Factur-X/ZUGFeRD XMP extension",
    /ConformanceLevel/i.test(xmp) && /DocumentType/i.test(xmp),
    fxFile,
  );

  // PDF/A OutputIntent with an embedded ICC profile (needed once colour/transparency is used)
  const intents = list(doc, entry(catalog, "OutputIntents"));
  add(
    "output-intent",
    "PDF/A OutputIntent (sRGB ICC)",
    intents.some(
      (intent) =>
        nameOf(entry(intent, "S")) === "GTS_PDFA1" && isStream(entry(intent, "DestOutputProfile")),
    ),
  );

  // the embedded XML attached as an Associated File with a relationship (ZUGFeRD requirement)
  const associated = list(doc, entry(catalog, "AF"));
  add(
    "associated-file",
    "embedded XML as Associated File",
    associated.some(
      (spec) =>
        AF_RELATIONSHIPS.has(nameOf(entry(spec, "AFRelationship")) ?? "") &&
        entry(spec, "EF") !== undefined,
    ),
  );

  // every font must be embedded: each font descriptor carries a font program, and a simple font
  // (Type1, TrueType, MMType1) has a descriptor at all - Helvetica named without one is not embedded.
  // A Type0 font's descendant carries the descriptor; a Type3 font draws its own glyphs.
  const descriptors = objects.filter((o) => nameOf(entry(o, "Type")) === "FontDescriptor");
  const embedded = descriptors.filter((d) =>
    ["FontFile", "FontFile2", "FontFile3"].some((key) => entry(d, key) !== undefined),
  );
  const bare = objects.filter(
    (o) =>
      nameOf(entry(o, "Type")) === "Font" &&
      SIMPLE_FONTS.has(nameOf(entry(o, "Subtype")) ?? "") &&
      entry(o, "FontDescriptor") === undefined,
  );
  add(
    "fonts-embedded",
    "all fonts embedded",
    whole && embedded.length === descriptors.length && bare.length === 0,
    unread ?? `${embedded.length}/${descriptors.length + bare.length} programs`,
  );

  return { ok: checks.every((c) => c.ok), checks };
}

// --- reading the object model (the reader keeps it close to the bytes, so these stay tiny) ---

const kindOf = (o: PdfObject | undefined) =>
  o !== null && typeof o === "object" && !Array.isArray(o) ? o.kind : undefined;
const isStream = (o: PdfObject | undefined): o is PdfStream => kindOf(o) === "stream";
const dictOf = (o: PdfObject | undefined): PdfDict | undefined =>
  kindOf(o) === "dict" ? (o as PdfDict) : isStream(o) ? o.dict : undefined;

const nameOf = (o: PdfObject | undefined) =>
  kindOf(o) === "name" ? (o as { name: string }).name : undefined;

/** An array entry's members, each reference followed; a single value counts as one. */
function list(doc: PdfDocument, o: PdfObject | undefined): PdfObject[] {
  const value = doc.resolve(o);
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map((member) => doc.resolve(member)!);
}

/** A stream's filters by name, each indirect reference followed. */
function filters(doc: PdfDocument, stream: PdfStream): string[] {
  const filter = doc.resolve(stream.dict.map.get("Filter"));
  return (Array.isArray(filter) ? filter : [filter])
    .map((f) => nameOf(doc.resolve(f)))
    .filter((n) => n !== undefined);
}

/**
 * The XMP as text. A stream that cannot be read - one that inflates past the reader's ceiling, built
 * to exhaust memory - has no metadata to show: the XMP checks fail, the command does not.
 */
function metadataText(doc: PdfDocument, stream: PdfStream): string {
  try {
    return Buffer.from(doc.streamData(stream)).toString("utf8");
  } catch {
    return "";
  }
}

/**
 * A JavaScript action anywhere inside an object - an annotation keeps its action inline, and an action
 * chains the next one inline (`/Next`) as deep as it likes: walked with a stack, never cut off.
 */
function hasJavaScript(root: PdfObject | undefined): boolean {
  const stack: (PdfObject | undefined)[] = [root];
  while (stack.length) {
    const o = stack.pop();
    if (o === undefined || o === null) continue;
    // One by one: spreading a huge array into push() overflows the call stack.
    if (Array.isArray(o)) {
      for (const member of o) stack.push(member);
      continue;
    }
    const dict = dictOf(o);
    if (!dict) continue;
    if (nameOf(dict.map.get("S")) === "JavaScript" || dict.map.has("JS")) return true;
    for (const value of dict.map.values()) stack.push(value);
  }
  return false;
}

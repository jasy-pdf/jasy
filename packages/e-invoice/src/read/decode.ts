import { NotAnInvoiceError } from "./errors.ts";

/**
 * XML bytes to text, in the encoding the file itself declares: a byte-order mark first, then the
 * `encoding` of the XML declaration, else UTF-8 (XML 1.0, appendix F). EN 16931 files are UTF-8 in
 * practice, but older producers write ISO-8859-1, and reading those as UTF-8 turns every umlaut into
 * a replacement character - a changed name on a legal document. Bytes that are not valid in the
 * declared encoding are refused, never repaired.
 */
export function decodeXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return decode("utf-8", bytes.subarray(3));
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode("utf-16be", bytes.subarray(2));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode("utf-16le", bytes.subarray(2));

  // The declaration is ASCII in every encoding we accept, so latin1 reads it safely.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const declared = /^<\?xml[^>]*\sencoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(head)?.[1];
  return decode(declared ? label(declared) : "utf-8", bytes);
}

function label(declared: string): string {
  const name = declared.toLowerCase();
  if (name === "utf-8" || name === "utf8") return "utf-8";
  if (name === "iso-8859-1" || name === "latin1" || name === "iso_8859-1") return "iso-8859-1";
  if (name === "iso-8859-15") return "iso-8859-15";
  if (name === "windows-1252" || name === "cp1252") return "windows-1252";
  if (name === "us-ascii" || name === "ascii") return "utf-8";
  throw new NotAnInvoiceError(
    `The XML declares the encoding "${declared}", which is not supported.`,
  );
}

function decode(encoding: string, bytes: Uint8Array): string {
  // WHATWG maps the label "iso-8859-1" to windows-1252, which agrees on every printable byte and
  // only differs on C1 controls - none of which may appear in XML text anyway.
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new NotAnInvoiceError(`The XML is not valid ${encoding.toUpperCase()} text.`);
  }
}

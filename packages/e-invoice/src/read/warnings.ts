/**
 * Something `readInvoice` noticed and the caller should know, without it stopping the read.
 * `code` is stable across versions - match on it, never on `message`.
 */
export interface ReadWarning {
  code: ReadWarningCode;
  message: string;
  /** Where in the XML, as `/rsm:CrossIndustryInvoice/...` with the standard prefixes. */
  path?: string;
}

export type ReadWarningCode =
  /** The PDF is encrypted, which PDF/A-3 forbids; it opened without a password. */
  | "pdf-encrypted"
  /** The invoice XML was picked by a fallback: no XMP file name, or not one the standard names. */
  | "invoice-file-guessed"
  /** The PDF carries more than one file that claims to be the invoice (BR-HYBRID-16). */
  | "invoice-file-ambiguous"
  /** The XMP names a file the PDF does not contain. */
  | "xmp-file-missing"
  /** BT-24 is not an identifier any known profile uses; the file is read as plain EN 16931. */
  | "profile-unknown"
  /** The XMP conformance level names another profile than BT-24 does (BR-HYBRID-15). */
  | "profile-mismatch";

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

/** A value the model has no place for, kept as it was written. */
export interface ReadExtra {
  /** Where in the XML, with the standard prefixes. */
  path: string;
  value: string;
  line: number;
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
  | "profile-mismatch"
  /** Values found no place in the model (an element no standard defines, or one below); see `extras`. */
  | "extras"
  /** A value does not parse as its term's type (a number, a date, a code); it is kept in `extras`. */
  | "invalid-value"
  /** A term occurs again where the standard allows it once; the first is kept, the rest in `extras`. */
  | "duplicate-term"
  /** Two VAT breakdown groups of one category disagree on a per-category term; the first is kept. */
  | "vat-group-conflict"
  /** A field the model requires is not in the file (a Minimum invoice has no lines); it stays absent. */
  | "missing-term";

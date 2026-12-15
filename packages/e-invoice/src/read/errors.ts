/** Base of every error `readInvoice` throws on purpose; anything else is a bug. */
export class InvoiceReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The XML is not well-formed. `line` and `column` are 1-based and point at the offending spot. */
export class XmlSyntaxError extends InvoiceReadError {
  readonly line: number;
  readonly column: number;

  constructor(reason: string, line: number, column: number) {
    super(`Malformed XML at line ${line}, column ${column}: ${reason}`);
    this.line = line;
    this.column = column;
  }
}

/** The input is readable but is no e-invoice: no invoice XML in the PDF, or an unknown root. */
export class NotAnInvoiceError extends InvoiceReadError {}

/** A real e-invoice format that `readInvoice` deliberately does not read (ZUGFeRD 1.0). */
export class UnsupportedInvoiceError extends InvoiceReadError {}

// Text of the XML -> the model's value types. A value that does not parse is never guessed: the
// caller reports it and keeps the text in `extras`.

import { decimal, equals, fromNumber } from "@jasy/decy";
import type { VatCategory } from "../model/tax.ts";

export type ValueKind = "text" | "number" | "boolean" | "date" | "binary" | "vat-category";

const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
export const VAT_CATEGORIES: ReadonlySet<string> = new Set<VatCategory>([
  "S",
  "Z",
  "E",
  "AE",
  "K",
  "G",
  "O",
  "L",
  "M",
]);

/** `+1.`, `.5` -> `1`, `0.5`: the same decimal in the form decy reads. */
const plain = (text: string) =>
  text
    .replace(/^\+/, "")
    .replace(/\.$/, "")
    .replace(/^(-?)\./, "$10.");

/** decy refuses what no double holds (Infinity, more than 30 decimals): that is "not exact" too. */
function exact(value: number, text: string): boolean {
  try {
    return Number.isFinite(value) && equals(fromNumber(value), decimal(plain(text)));
  } catch {
    return false;
  }
}

export type Parsed = { value: unknown } | { problem: string };

/** `format` is the date format code of the element (UNTDID 2379); only 102 is a calendar day. */
export function parseValue(kind: ValueKind, raw: string, format?: string): Parsed {
  if (kind === "text") return { value: raw };
  const text = raw.trim();
  switch (kind) {
    case "number": {
      if (!DECIMAL.test(text)) return { problem: `"${text}" is no number` };
      // The model holds numbers: a figure a double cannot carry exactly is kept as text, never rounded.
      const value = Number(text);
      return exact(value, text)
        ? { value }
        : { problem: `${text} cannot be held exactly as a number` };
    }
    case "boolean":
      return text === "true" || text === "false"
        ? { value: text === "true" }
        : { problem: `"${text}" is neither true nor false` };
    case "vat-category":
      return VAT_CATEGORIES.has(text)
        ? { value: text }
        : { problem: `"${text}" is no VAT category of EN 16931` };
    case "date":
      return parseDate(text, format);
    case "binary":
      return parseBase64(text);
  }
}

/** CII writes a date as `20270410` with format code 102; UBL as an ISO date, `format` "iso". */
function parseDate(text: string, format = "102"): Parsed {
  if (format !== "102" && format !== "iso") {
    return { problem: `date format ${format} is no calendar day (102)` };
  }
  const match = (format === "iso" ? /^(\d{4})-(\d{2})-(\d{2})$/ : /^(\d{4})(\d{2})(\d{2})$/).exec(
    text,
  );
  if (!match) {
    return {
      problem: `"${text}" is no date ${format === "iso" ? "YYYY-MM-DD" : "in format 102 (YYYYMMDD)"}`,
    };
  }
  const [, y, m, d] = match;
  const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (day.getUTCMonth() !== Number(m) - 1 || day.getUTCDate() !== Number(d)) {
    return { problem: `"${text}" is no calendar day` };
  }
  return { value: `${y}-${m}-${d}` };
}

function parseBase64(text: string): Parsed {
  const clean = text.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    return { problem: "the attachment is no valid base64" };
  }
  return { value: new Uint8Array(Buffer.from(clean, "base64")) };
}

/**
 * An amount's currencyID is syntax when it names the invoice currency (BT-5), or the VAT accounting
 * currency (BT-6) on the tax total that is stated in it (BT-111). Any other is a problem.
 */
export function currencyProblem(
  value: string,
  currency: string | undefined,
  taxCurrency: string | undefined,
  taxTotal: boolean,
): string | undefined {
  if (value === currency || (taxTotal && value === taxCurrency)) return undefined;
  return `the amount is stated in ${value}, the invoice in ${currency ?? "no currency"}`;
}

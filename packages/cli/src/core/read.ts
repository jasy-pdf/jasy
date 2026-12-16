import { readFileSync } from "node:fs";
import {
  computeInvoice,
  InvoiceReadError,
  readInvoice as readEInvoice,
  type ComputedInvoice,
  type Invoice,
  type ReadInvoiceResult,
} from "@jasy/e-invoice";
import type { InvoiceMeta } from "./detect.js";

// The "read anything" orchestrator: the bytes of a ZUGFeRD / XRechnung PDF or of a bare e-invoice XML
// in, the invoice and what it is out - read by @jasy/e-invoice's `readInvoice`, the same reader every
// user of the library gets. UI-agnostic on purpose: `read`, `validate`, `export` and the TUI call it.

export interface ReadResult {
  isPdf: boolean;
  /** The invoice XML; empty when a PDF holds none. */
  xml: string;
  meta: InvoiceMeta;
  /** What the reader found beside the invoice: warnings, extras, the file name. */
  read?: ReadInvoiceResult;
  invoice?: Invoice;
  /** The totals computed from the lines; absent when the lines do not carry them (Minimum). */
  totals?: ComputedInvoice;
  /** Why the file is no invoice. */
  error?: string;
}

const UNKNOWN: InvoiceMeta = { syntax: "unknown", profile: "unknown", guideline: null };

export async function readInvoice(data: Uint8Array): Promise<ReadResult> {
  // As the reader decides it: a PDF may carry junk before its header, readers look within the first KB.
  const isPdf = Buffer.from(data.subarray(0, 1024)).toString("latin1").includes("%PDF-");
  let read: ReadInvoiceResult;
  try {
    read = await readEInvoice(data);
  } catch (e) {
    if (!(e instanceof InvoiceReadError)) throw e;
    const xml = isPdf ? "" : Buffer.from(data).toString("utf-8");
    return { isPdf, xml, meta: UNKNOWN, error: e.message };
  }
  let totals: ComputedInvoice | undefined;
  try {
    totals = computeInvoice(read.invoice);
  } catch {
    totals = undefined;
  }
  return {
    isPdf,
    xml: read.xml,
    meta: {
      syntax: read.syntax === "cii" ? "CII" : "UBL",
      profile: read.profile,
      guideline: read.specification,
    },
    read,
    invoice: read.invoice,
    totals,
  };
}

export function readInvoiceFile(path: string): Promise<ReadResult> {
  return readInvoice(readFileSync(path));
}

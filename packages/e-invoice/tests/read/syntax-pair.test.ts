import { isDeepStrictEqual } from "node:util";
import { describe, it, expect } from "vitest";
import { toCII } from "../../src/cii.ts";
import { computeInvoice } from "../../src/compute.ts";
import type { Invoice } from "../../src/invoice.ts";
import { readInvoice } from "../../src/read/read-invoice.ts";
import { toUBL } from "../../src/ubl.ts";
import { hardInvoice } from "../support/hard-numbers.ts";
import { maximalInvoice } from "../support/maximal.ts";

/**
 * The oracle for the UBL reader: one invoice written in both syntaxes reads into one model. Each
 * difference left is named with its reason; a new one fails, and so does one that went away.
 */

const flat = (value: unknown, path = "", out: Record<string, unknown> = {}) => {
  if (value instanceof Uint8Array) out[path] = `${value.length} bytes`;
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value))
      flat(child, path ? `${path}.${key}` : key, out);
  } else out[path] = value;
  return out;
};

/** Where the two files say different things, and why. */
const KNOWN: Record<string, Record<string, string>> = {
  maximal: {
    "payment.means.0.account.iban":
      "UBL tells an IBAN by its shape; the fixture's MARK-IBAN has none",
    "payment.means.0.account.accountNumber": "the same account, read as a national number",
    "project.name": "UBL's ProjectReference has an ID only",
    "seller.contacts.0.department": "UBL's Contact has no department (BT-41-0)",
    "buyer.contacts.0.department": "UBL's Contact has no department (BT-56-0)",
    "lines.0.grossPrice.baseQuantity.value": "UBL's Price has one base quantity, the net price's",
    "lines.0.grossPrice.baseQuantity.unit": "the same",
  },
  hard: {},
};

async function pair(invoice: Invoice, profile: "en16931" | "xrechnung") {
  const computed = computeInvoice(invoice);
  const cii = await readInvoice(toCII(invoice, computed, profile));
  const ubl = await readInvoice(toUBL(invoice, computed, profile));
  const a = flat(cii.invoice);
  const b = flat(ubl.invoice);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return {
    cii,
    ubl,
    values: keys.length,
    differ: keys.filter((key) => !isDeepStrictEqual(a[key], b[key])).sort(),
  };
}

describe("CII and UBL of one invoice read the same", () => {
  const cases = [
    ["maximal", maximalInvoice, "en16931"],
    ["hard", hardInvoice, "en16931"],
    ["hard", hardInvoice, "xrechnung"],
  ] as const;

  it.each(cases)("%s in %s", async (name, invoice, profile) => {
    const { cii, ubl, values, differ } = await pair(invoice, profile);
    expect(differ).toEqual(Object.keys(KNOWN[name]!).sort());
    expect(values).toBeGreaterThan(100);
    expect([cii.syntax, ubl.syntax]).toEqual(["cii", "ubl"]);
    for (const read of [cii, ubl]) {
      expect(read.extras).toEqual([]);
      expect(read.warnings).toEqual([]);
    }
  });
});

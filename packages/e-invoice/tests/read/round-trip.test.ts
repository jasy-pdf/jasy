import { describe, it, expect } from "vitest";
import { toCII } from "../../src/cii.ts";
import { toUBL } from "../../src/ubl.ts";
import { computeInvoice } from "../../src/compute.ts";
import { complete } from "../../src/write/complete.ts";
import { readInvoice } from "../../src/read/read-invoice.ts";
import type { Invoice } from "../../src/invoice.ts";
import { maximalInvoice } from "../support/maximal.ts";
import { hardInvoice } from "../support/hard-numbers.ts";

// What we write, we read back as exactly the invoice the writer wrote: `complete(invoice)`, every
// value, not only every field. Comparing bytes alone is not enough - a reader that leaves a value
// raw ("#AAI#text" as note text) writes the same bytes again and passes.

type Profile = "en16931" | "xrechnung";
const WRITERS = { CII: toCII, UBL: toUBL };

/** What UBL has no element for, so it cannot come back. */
function withoutUblGaps(invoice: Invoice): Invoice {
  const copy = structuredClone(invoice);
  if (copy.project) delete copy.project.name; // BT-11-0
  for (const party of [copy.seller, copy.buyer])
    for (const c of party.contacts ?? []) delete c.department; // BT-41-0, BT-56-0
  for (const l of copy.lines) if (l.grossPrice) delete l.grossPrice.baseQuantity; // BT-149-1
  // UBL tells an IBAN by its shape; MARK-IBAN has none and comes back as an account number.
  for (const m of copy.payment?.means ?? [])
    if (m.account?.iban?.startsWith("MARK-")) {
      m.account = { ...m.account, accountNumber: m.account.iban };
      delete m.account.iban;
    }
  return copy;
}

async function roundTrip(invoice: Invoice, syntax: keyof typeof WRITERS, profile: Profile) {
  const computed = computeInvoice(invoice);
  const xml = WRITERS[syntax](invoice, computed, profile);
  const read = await readInvoice(xml);
  expect(read.warnings).toEqual([]);
  expect(read.extras).toEqual([]);
  const written = complete(invoice, computed, profile);
  expect(read.invoice).toEqual(syntax === "UBL" ? withoutUblGaps(written) : written);
  // And the same bytes once more.
  expect(WRITERS[syntax](read.invoice, computeInvoice(read.invoice), profile)).toBe(xml);
}

const nasty = `<b>"Müller" & 'Söhne'</b> ]]> €`;

describe.each(["CII", "UBL"] as const)("%s: what we write reads back as written", (syntax) => {
  it("the maximal invoice", () => roundTrip(maximalInvoice, syntax, "en16931"));

  it.each(["en16931", "xrechnung"] as const)("the half-cent invoice as %s", (profile) =>
    roundTrip(hardInvoice, syntax, profile),
  );

  it("free text that would break the XML", () =>
    roundTrip(
      {
        ...hardInvoice,
        notes: [{ text: nasty, subjectCode: "AAI" }],
        lines: hardInvoice.lines.map((l) => ({ ...l, name: nasty })),
      },
      syntax,
      "en16931",
    ));
});

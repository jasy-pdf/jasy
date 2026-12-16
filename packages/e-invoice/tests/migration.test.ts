import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { MOVED_IN_RC2, Rc1InvoiceError, rc1Fields } from "../src/migration.ts";
import { computeInvoice } from "../src/compute.ts";
import { en16931Problems, xrechnungProblems } from "../src/profile-check.ts";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";
import type { Invoice } from "../src/invoice.ts";
import { rc1Invoice } from "./support/rc1-invoice.ts";
import { rc1Migrated } from "./support/rc1-migrated.ts";
import { modelType } from "./support/model-type.ts";

// rc.1 code must get a clear answer, and the answer must be right: the invoice moved as the table
// says writes what rc.1 wrote.

const rc1 = rc1Invoice as unknown as Invoice;
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/rc1/${name}`, import.meta.url), "utf8");

describe("an invoice written for rc.1", () => {
  it("is refused with every moved field named, not crashed on", () => {
    let error: unknown;
    try {
      computeInvoice(rc1);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Rc1InvoiceError);
    // The frozen invoice sets every field of the table: each one is found, none twice.
    expect((error as Rc1InvoiceError).fields).toEqual(MOVED_IN_RC2);
    expect((error as Error).message).toContain("payment.iban  ->  payment.means[0].account.iban");
  });

  it.each(MOVED_IN_RC2.map((f) => [f.was, f] as const))("finds %s on its own", (was) => {
    const others = MOVED_IN_RC2.filter((f) => f.was !== was);
    // Without this one field, it alone drops out of the answer.
    const without = structuredClone(rc1Invoice) as Record<string, unknown>;
    removeAt(without, was);
    expect(rc1Fields(without).map((f) => f.was)).toEqual(others.map((f) => f.was));
  });

  it("is answered by the pre-flight in sentences, one per field", () => {
    expect(en16931Problems(rc1)).toHaveLength(MOVED_IN_RC2.length);
    expect(xrechnungProblems(rc1)).toHaveLength(MOVED_IN_RC2.length);
    expect(en16931Problems(rc1)[0]).toBe("dueDate moved to payment.terms[0].dueDate in rc.2.");
  });

  it("is refused by the writers too, whatever the figures came from", () => {
    const figures = computeInvoice(rc1Migrated);
    expect(() => toCII(rc1, figures)).toThrow(Rc1InvoiceError);
    expect(() => toUBL(rc1, figures)).toThrow(Rc1InvoiceError);
  });
});

describe("the table is right", () => {
  it("points every field at a place that exists", () => {
    const model = modelType();
    for (const { now } of MOVED_IN_RC2) {
      if (now.startsWith("(")) continue;
      const path = now.replace(/\[0\]/g, "[]");
      // A list at the end (`cashDiscounts`) is the whole list moved.
      expect(model.problem(path) && model.problem(`${path}[]`), now).toBeUndefined();
    }
  });

  it.each(["en16931", "xrechnung"] as const)("moved as it says, writes rc.1's CII (%s)", (p) => {
    expect(toCII(rc1Migrated, computeInvoice(rc1Migrated), p)).toBe(fixture(`cii-${p}.xml`));
  });

  it.each(["en16931", "xrechnung"] as const)("and rc.1's UBL (%s)", (p) => {
    // One deliberate change: BT-18 (an invoiced object) now precedes BG-24 (a supporting document).
    // Both are AdditionalDocumentReference; the order of the same element carries no meaning.
    const written = toUBL(rc1Migrated, computeInvoice(rc1Migrated), p);
    expect(sortedDocuments(written)).toBe(sortedDocuments(fixture(`ubl-${p}.xml`)));
  });
});

function sortedDocuments(xml: string): string {
  const blocks =
    xml.match(/<cac:AdditionalDocumentReference>[\s\S]*?<\/cac:AdditionalDocumentReference>/g) ??
    [];
  const at = xml.indexOf(blocks[0]!);
  const rest = blocks.reduce((s, b) => s.replace(b, ""), xml);
  return rest.slice(0, at) + [...blocks].sort().join("") + rest.slice(at);
}

function removeAt(root: Record<string, unknown>, path: string): void {
  const steps = path.split(".");
  const last = steps.pop()!;
  let targets: unknown[] = [root];
  for (const step of steps) {
    const list = step.endsWith("[]");
    const name = list ? step.slice(0, -2) : step;
    targets = targets.flatMap((t) => {
      const next = (t as Record<string, unknown>)[name];
      return list ? (next as unknown[]) : [next];
    });
  }
  const list = last.endsWith("[]");
  for (const t of targets) delete (t as Record<string, unknown>)[list ? last.slice(0, -2) : last];
}

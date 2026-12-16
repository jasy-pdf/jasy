import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
// @ts-expect-error - a plain .mjs script without types
import { formatFields, invoiceFields } from "../../scripts/gen-api.mjs";
import { MOVED_IN_RC2 } from "../../src/migration.ts";

// Users write invoices against these fields. A field is only ever ADDED: one that disappears, moves or
// changes type breaks every invoice that sets it. That happened once, in rc.2, and the table in
// `src/migration.ts` answers for it; it does not happen again.

const lines = (name: string) =>
  readFileSync(new URL(`../../api/${name}`, import.meta.url), "utf8")
    .trim()
    .split("\n");
const now = (formatFields(invoiceFields()) as string).trim().split("\n");

describe("the Invoice fields users write against", () => {
  const frozen = lines("invoice-fields.txt");

  it("keeps every field it had, with its type", () => {
    const broken = frozen.filter((line) => !now.includes(line));
    // Not a snapshot to regenerate: a line here is a field users set that no longer works.
    expect(broken, "an existing field disappeared or changed type - that breaks users").toEqual([]);
  });

  it("lists every field it has (new fields: node packages/e-invoice/scripts/gen-api.mjs)", () => {
    expect(now.filter((line) => !frozen.includes(line))).toEqual([]);
  });
});

describe("every field rc.1 took", () => {
  // Widened, not moved: every value rc.1 took is still taken.
  const WIDENED: Record<string, string> = {
    type: "InvoiceTypeCode, a few codes, became any UNTDID 1001 code",
  };

  it("still works, or is in the migration table", () => {
    const unanswered = lines("rc1-fields.txt").filter((line) => {
      const path = line.slice(0, line.indexOf(":"));
      if (now.includes(line) || path in WIDENED) return false;
      return !MOVED_IN_RC2.some(
        (f) => path === f.was || path.startsWith(`${f.was}.`) || path.startsWith(`${f.was}[]`),
      );
    });
    expect(unanswered).toEqual([]);
  });
});

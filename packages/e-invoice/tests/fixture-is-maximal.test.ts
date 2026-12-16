import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BINDINGS } from "../src/model/binding.ts";
import { computeInvoice } from "../src/compute.ts";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";
import { complete } from "../src/write/complete.ts";
import { readInvoice } from "../src/read/read-invoice.ts";
import { maximalInvoice } from "./support/maximal.ts";

/**
 * `maximalInvoice` claims to set EVERY term of EN 16931. This checks the claim against the register,
 * on the values themselves: a field counts when the fixture SETS it, not when its name appears in
 * the file. A fixture that is "maximal" by name quietly stops covering what it should, and every
 * symmetry test built on it goes green for the wrong reason.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

/** BT-48 and BT-63 are VAT ids; the element they share reads a tax number too, which is Extended. */
const NOT_EN = new Set(["buyer.taxNumber", "sellerTaxRepresentative.taxNumber"]);

/** Every model field an EN 16931 term is bound to, `[]` kept. */
const EN_FIELDS: string[] = [
  ...new Set(
    [...BINDINGS.values()].flatMap((rows) =>
      rows.flatMap(({ term, binding }) =>
        "path" in binding && term.enCardinality ? binding.path.split(" | ") : [],
      ),
    ),
  ),
]
  .filter((field) => !NOT_EN.has(field))
  .sort();

/** The fields `value` sets; a VAT category key of `vatExemptionReasons` reads as the field itself. */
function setFields(value: unknown, path = "", out = new Set<string>()): Set<string> {
  if (value === undefined) return out;
  if (Array.isArray(value)) value.forEach((v) => setFields(v, `${path}[]`, out));
  else if (value && typeof value === "object" && !(value instanceof Uint8Array)) {
    for (const [key, child] of Object.entries(value))
      setFields(child, path ? `${path}.${key}` : key, out);
  } else out.add(path.replace(/^vatExemptionReasons\.[A-Z]+\./, "vatExemptionReasons."));
  return out;
}

const computed = computeInvoice(maximalInvoice);
const written = setFields(complete(maximalInvoice, computed, "en16931"));

describe("the maximal fixture really is maximal", () => {
  it("found the register at all", () => {
    expect(EN_FIELDS.length).toBeGreaterThan(150);
    expect(EN_FIELDS).toContain("vatExemptionReasons.code");
  });

  it.each(EN_FIELDS)("sets %s", (field) => {
    expect(written.has(field)).toBe(true);
  });

  it("is the only one of its kind", () => {
    // Two fixtures called "maximal" is how the first one drifted. The others must import this.
    for (const file of [
      "tests/completeness.test.ts",
      "tests/cii-order.test.ts",
      "tests/ubl-order.test.ts",
    ]) {
      expect(read(file), file).toContain("support/maximal");
      expect(read(file), file).not.toMatch(/const maximal(Invoice)?\s*:\s*Invoice\s*=\s*\{/);
    }
  });
});

describe("every EN term of it comes back out of both syntaxes", () => {
  it("CII", async () => {
    const back = setFields((await readInvoice(toCII(maximalInvoice, computed))).invoice);
    expect(EN_FIELDS.filter((field) => !back.has(field))).toEqual([]);
  });

  it("UBL, but for what it has no element for", async () => {
    const back = setFields((await readInvoice(toUBL(maximalInvoice, computed))).invoice);
    expect(EN_FIELDS.filter((field) => !back.has(field))).toEqual([
      // Factur-X's own details of a term (the register's -0 / -1 rows).
      "buyer.contacts[].department",
      "lines[].grossPrice.baseQuantity.unit",
      "lines[].grossPrice.baseQuantity.value",
      // UBL tells an IBAN by its shape; MARK-IBAN has none and reads back as an account number.
      "payment.means[].account.iban",
      "project.name",
      "seller.contacts[].department",
    ]);
  });
});

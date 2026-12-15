import { describe, it, expect } from "vitest";
import { CII_ORDER, CII_ROOT } from "../../src/model/cii-order.ts";
import { UBL_ORDER, UBL_ROOT } from "../../src/model/ubl-order.ts";
import { BINDINGS } from "../../src/model/binding.ts";
import { UBL_FIELDS } from "../../src/model/ubl-binding.ts";
import type { Order } from "../../src/write/tree.ts";
// @ts-expect-error - a plain .mjs script without types
import { ciiOrder } from "../../scripts/gen-cii-order.mjs";
// @ts-expect-error - a plain .mjs script without types
import { ublOrder } from "../../scripts/gen-ubl-order.mjs";

// The writers place every element by these generated tables, so a stale table is a wrong file.

const asTable = (types: Record<string, [string, string, boolean][]>) =>
  Object.fromEntries(
    Object.entries(types)
      .filter(([, children]) => children.length)
      .map(([type, children]) => [
        type,
        children.map(([name, child, optional]) => (optional ? [name, child, true] : [name, child])),
      ]),
  );

/** The type a binding path ends in, or the step it cannot take. */
function walk(path: string, root: readonly [string, string], order: Order): string {
  const steps = path
    .split("/")
    .filter(Boolean)
    .map((step) => step.replace(/\[.*\]$/, ""));
  if (steps[0] !== root[0]) return `root ${steps[0]}`;
  let type = root[1];
  for (const step of steps.slice(1)) {
    if (step.startsWith("@")) break;
    const child = order[type]?.find(([name]) => name === step);
    if (!child) return `${step} in ${type}`;
    type = child[1];
  }
  return "";
}

describe("the order tables are the generators' output", () => {
  it("CII, from the Factur-X Extended XSD", () => {
    const { root, types } = ciiOrder();
    expect([...CII_ROOT]).toEqual(root);
    expect(CII_ORDER).toEqual(asTable(types));
  });

  it("UBL, from the UBL 2.1 XSD", () => {
    const { root, types } = ublOrder();
    expect([...UBL_ROOT]).toEqual(root);
    expect(UBL_ORDER).toEqual(asTable(types));
  });
});

describe("every bound path has its place in the schema", () => {
  it("CII", () => {
    const misplaced = [...BINDINGS.values()]
      .flat()
      .map(({ term }) => [term.id, term.path, walk(term.path, CII_ROOT, CII_ORDER)])
      .filter(([, , miss]) => miss);
    expect(misplaced).toEqual([]);
  });

  it("UBL", () => {
    const misplaced = [...UBL_FIELDS.keys()]
      .map((path) => [path, walk(path, ["Invoice", UBL_ROOT[1]], UBL_ORDER)])
      .filter(([, miss]) => miss);
    expect(misplaced).toEqual([]);
  });
});

import { BINDINGS } from "../model/binding.ts";
import { REQUIRED } from "../model/required.ts";
import { TERMS, type Term } from "../terms.ts";
import type { ReadWarning } from "./warnings.ts";

const named = (term: Term) => `${term.id} (${term.name})`;
const categoryFree = (path: string) =>
  path.replace(/^vatExemptionReasons\.[A-Z]+/, "vatExemptionReasons.*");

/**
 * Model path -> the register term it is, for a message that names the BT. A group (BG-8) is the
 * field its terms share, the deepest prefix of their model paths.
 */
const TERM_OF: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  const bound = [...BINDINGS.entries()].flatMap(([cii, rows]) =>
    rows.flatMap(({ term, binding }) =>
      "path" in binding ? binding.path.split(" | ").map((path) => ({ cii, term, path })) : [],
    ),
  );
  for (const { term, path } of bound) {
    if (!map.has(categoryFree(path))) map.set(categoryFree(path), named(term));
  }
  for (const group of TERMS) {
    if (group.kind !== "group") continue;
    const paths = bound
      .filter(({ cii }) => cii.startsWith(`${group.path}/`))
      .map(({ path }) => path.split("."));
    if (paths.length === 0) continue;
    const shared: string[] = [];
    for (const [k, step] of paths[0]!.entries()) {
      if (paths.some((p) => p[k] !== step) || k === paths[0]!.length - 1) break;
      shared.push(step);
    }
    const field = shared.join(".").replace(/\[\]$/, "");
    if (field && !map.has(field)) map.set(field, named(group));
  }
  return map;
})();

/**
 * Reports every field the model's types require and the file does not carry. The invoice is
 * returned without it - a file below EN 16931 (Minimum, Basic WL) or a broken one is still read.
 */
export function reportMissing(invoice: Record<string, unknown>, warnings: ReadWarning[]): void {
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, `${path}[]`);
      return;
    }
    if (!value || typeof value !== "object" || value instanceof Uint8Array) return;
    const object = value as Record<string, unknown>;
    const key = path || ".";
    for (const field of REQUIRED[categoryFree(key)] ?? []) {
      if (object[field] !== undefined) continue;
      const at = path ? `${path}.${field}` : field;
      const term = TERM_OF.get(categoryFree(at));
      warnings.push({
        code: "missing-term",
        message: `${term ?? at} is missing.`,
        path: at,
      });
    }
    for (const [field, child] of Object.entries(object))
      visit(child, path ? `${path}.${field}` : field);
  };
  visit(invoice, "");
}

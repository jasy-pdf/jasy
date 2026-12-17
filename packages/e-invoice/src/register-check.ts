// What an EN 16931 / XRechnung file may hold, read off the standard rather than written as rules:
// - the EN 16931 schema (src/model/en-schema.ts) says which elements exist and how often - a field
//   whose element it lacks is Factur-X Extended, a list past its maxOccurs has entries no file holds;
// - the register (src/terms.ts) says which terms EN 16931 requires once their group is there.
// The writers refuse the first two (the file would be invalid or lose data); all three are sentences
// in the pre-flight, and the reader reports the third.

import { BINDINGS, LIST_ELEMENTS, OVERFLOW, PER_CATEGORY } from "./model/binding.ts";
import { EN_ROOT, EN_TYPES } from "./model/en-schema.ts";
import { TERMS, type Term } from "./terms.ts";

export interface RegisterProblem {
  kind: "extended-only" | "too-many" | "missing";
  /** The model path, with the entry, e.g. `payment.terms[1].description`. */
  path: string;
  message: string;
}

/** A bound model field: its term, the CII path, and the model path's alternatives (`a | b`). */
interface Field {
  term: Term;
  paths: string[];
}

const FIELDS: readonly Field[] = [...BINDINGS.values()].flatMap((rows) =>
  rows.flatMap(({ term, binding }) =>
    // The VAT breakdown and its per-category terms are derived by compute.ts, never set by hand.
    "path" in binding && !term.path.startsWith(`${PER_CATEGORY}/`)
      ? [{ term, paths: binding.path.split(" | ") }]
      : [],
  ),
);

/** The VAT breakdown's own bound fields (the per-category exemption reasons and tax point aside). */
const PER_CATEGORY_FIELDS: readonly Field[] = [...BINDINGS.values()].flatMap((rows) =>
  rows.flatMap(({ term, binding }) =>
    "path" in binding &&
    term.path.startsWith(`${PER_CATEGORY}/`) &&
    binding.path.startsWith("totals.vatBreakdown[]")
      ? [{ term, paths: binding.path.split(" | ") }]
      : [],
  ),
);

/**
 * How often each element of a CII path may occur in an EN 16931 file, outermost first (0 =
 * unbounded); `undefined` when EN 16931 has no such element. An attribute is its element's.
 */
const occursCache = new Map<string, number[] | undefined>();
function enOccurs(path: string): number[] | undefined {
  if (!occursCache.has(path)) occursCache.set(path, schemaOccurs(path));
  return occursCache.get(path);
}

function schemaOccurs(path: string): number[] | undefined {
  const steps = path.split("/").filter((step) => step && !step.startsWith("@"));
  if (steps.shift() !== EN_ROOT[0]) return undefined;
  const occurs: number[] = [];
  let type: string = EN_ROOT[1];
  for (const step of steps) {
    const child = EN_TYPES[type]?.find(([name]) => name === step);
    if (!child) return undefined;
    occurs.push(child[2]);
    type = child[1];
  }
  return occurs;
}

const depthOf = (path: string) => path.split("/").filter((s) => s && !s.startsWith("@")).length - 1;

/** The list elements above a CII path (itself included), outermost first - one per `[]` of its model path. */
const listsCache = new Map<string, string[]>();
const listsAbove = (path: string): string[] => {
  let lists = listsCache.get(path);
  if (!lists) {
    lists = [...LIST_ELEMENTS]
      .filter((list) => path === list || path.startsWith(`${list}/`))
      .sort((a, b) => a.length - b.length);
    listsCache.set(path, lists);
  }
  return lists;
};

interface Value {
  path: string;
  indices: number[];
}

const stepsCache = new Map<string, [string, boolean][]>();
const stepsOf = (path: string): [string, boolean][] => {
  let steps = stepsCache.get(path);
  if (!steps) {
    steps = path.split(".").map((step) => [step.replace(/\[\]$/, ""), step.endsWith("[]")]);
    stepsCache.set(path, steps);
  }
  return steps;
};

/** Every value set at a model path, with the entry of each list on the way. */
function valuesAt(invoice: unknown, path: string): Value[] {
  let found: { value: unknown; path: string; indices: number[] }[] = [
    { value: invoice, path: "", indices: [] },
  ];
  for (const [name, list] of stepsOf(path)) {
    found = found.flatMap(({ value, path: at, indices }) => {
      if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, name))
        return [];
      const next = (value as Record<string, unknown>)[name];
      const here = at ? `${at}.${name}` : name;
      if (!list) return next === undefined ? [] : [{ value: next, path: here, indices }];
      return Array.isArray(next)
        ? next.map((entry, i) => ({
            value: entry,
            path: `${here}[${i}]`,
            indices: [...indices, i],
          }))
        : [];
    });
  }
  return found
    .filter(({ value }) => value !== undefined && value !== "")
    .map(({ path: p, indices }) => ({ path: p, indices }));
}

/** The model path up to its k-th list, with the entries before it: `lines[0].notes` for k = 1. */
function listAt(path: string, k: number): string {
  let at = -1;
  for (let j = 0; j <= k; j++) at = path.indexOf("[", at + 1);
  return path.slice(0, at);
}

/**
 * An entry of a group: its list indices, and the model lists they belong to - BT-17, BT-18 and BG-24
 * share one CII element, so the element alone does not tell a tender from an attachment.
 */
const entry = (modelPath: string, indices: number[], depth: number) =>
  `${modelPath.split("[]").slice(0, depth).join("[]")}#${indices.slice(0, depth).join(",")}`;

/**
 * A business term of EN 16931 - not one of Factur-X's structure rows (`-0`, `-00`: a format code, a
 * tax scheme, a wrapper), which the writer derives. EN's own sub-terms (`BT-34-1`, a scheme) count.
 */
const businessTerm = (term: Term) => !/-0+$/.test(term.id);

const parentOf = (term: Term) => term.path.slice(0, term.path.lastIndexOf("/"));

/** An entry key cut to the lists of a shallower group. */
function trim(at: string, depth: number): string {
  const [lists, indices] = at.split("#");
  const kept = lists!.split("[]").slice(0, depth).join("[]");
  return `${kept}#${indices!.split(",").filter(Boolean).slice(0, depth).join(",")}`;
}

/**
 * The groups of the register (BG-8, BG-25 ...) with the model path their terms share - the field a
 * missing group is named by. A group whose terms share no field has no place to name it at.
 */
const GROUPS: readonly { term: Term; path: string }[] = TERMS.filter(
  (t) => t.kind === "group" && !/-0+$/.test(t.id),
).flatMap((term) => {
  const paths = FIELDS.filter((f) => f.term.path.startsWith(`${term.path}/`)).map((f) =>
    f.paths[0]!.split("."),
  );
  if (!paths.length) return [];
  const shared: string[] = [];
  for (const [k, step] of paths[0]!.entries()) {
    if (paths.some((p) => p[k] !== step) || k === paths[0]!.length - 1) break;
    shared.push(step);
  }
  const path = shared.join(".").replace(/\[\]$/, "");
  return path ? [{ term, path }] : [];
});

/** The fields by the invoice key their paths start at: an invoice sets only a few of the keys. */
const BY_ROOT: ReadonlyMap<string, Field[]> = (() => {
  const map = new Map<string, Field[]>();
  for (const field of FIELDS) {
    for (const root of new Set(field.paths.map((p) => p.split(/[.[]/)[0]!))) {
      map.set(root, [...(map.get(root) ?? []), field]);
    }
  }
  return map;
})();

/** Model paths bound at more than one element: the writer picks the element by the value. */
const SHARED: ReadonlySet<string> = (() => {
  const elements = new Map<string, Set<string>>();
  for (const { term, paths } of FIELDS) {
    if (term.path.includes("/@")) continue;
    for (const p of paths) elements.set(p, (elements.get(p) ?? new Set()).add(term.path));
  }
  return new Set([...elements].filter(([, at]) => at.size > 1).map(([p]) => p));
})();

/** A field's element and every element above it, with how many lists lie above each. */
const ANCESTORS: ReadonlyMap<Field, [string, number][]> = new Map(
  FIELDS.map((field) => {
    // The field's own element too: an attribute (BT-34-1, a scheme) belongs to it. Not when the
    // value may go to another element instead - an id without a scheme is ram:ID, with one
    // ram:GlobalID - for then the value does not say which of the two is there.
    const own = !field.term.path.includes("/@") && !field.paths.some((p) => SHARED.has(p));
    const above: [string, number][] = own
      ? [[field.term.path, listsAbove(field.term.path).length]]
      : [];
    for (let p = field.term.path; p.includes("/"); ) {
      p = p.slice(0, p.lastIndexOf("/"));
      above.push([p, listsAbove(p).length]);
    }
    return [field, above];
  }),
);

/**
 * The fields that give a required term: itself, and an optional alternative beside it - BT-84 an
 * IBAN, BT-84-0 a national account number.
 */
const ALTERNATIVES: ReadonlyMap<Field, Field[]> = new Map(
  FIELDS.map((field) => [
    field,
    FIELDS.filter(
      ({ term }) =>
        parentOf(term) === parentOf(field.term) &&
        (term.id === field.term.id ||
          (term.id === `${field.term.id}-0` && !term.enCardinality.startsWith("1"))),
    ),
  ]),
);

/** The alternative of `paths` a value was found at: its path with the entries taken out. */
const modelPathOf = (value: Value, paths: string[]) =>
  paths.find((p) => p === value.path.replace(/\[\d+\]/g, "[]")) ?? paths[0]!;

/** The model field holding a line's first price of each kind; further ones are `additionalPrices`. */
const FIRST_PRICE: Record<string, string> = { gross: "grossPrice", net: "netUnitPrice" };

/**
 * Profiles beyond EN 16931. A Factur-X Extended file is measured by the Extended register; the
 * XRechnung extension has rules of its own we hold no register for (a sub line may lack a unit), so
 * nothing is said to be missing from it rather than something wrong.
 */
const BEYOND_EN: Record<string, "extended" | "unknown"> = {
  extended: "extended",
  "xrechnung-extension": "unknown",
};

/**
 * What an invoice holds that EN 16931 does not allow, and what EN 16931 requires that is missing -
 * Factur-X Extended's rules for a file of that profile. `profile` is the file's when reading; what
 * jasy writes is EN 16931.
 */
export function registerProblems(invoice: object, profile = "en16931"): RegisterProblem[] {
  const beyond = BEYOND_EN[profile];
  const extended = beyond !== undefined;
  const problems: RegisterProblem[] = [];
  const present = new Map<Field, Value[]>();
  for (const root of Object.keys(invoice)) {
    for (const field of BY_ROOT.get(root) ?? []) {
      const values = field.paths.flatMap((path) => valuesAt(invoice, path));
      if (values.length) present.set(field, values);
    }
  }

  const reported = new Set<string>();
  const report = (problem: RegisterProblem) => {
    if (reported.has(problem.path)) return;
    reported.add(problem.path);
    problems.push(problem);
  };

  for (const [{ term }, values] of extended ? [] : present) {
    const occurs = enOccurs(term.path);
    if (!occurs) {
      for (const value of values) {
        report({
          kind: "extended-only",
          path: value.path,
          message: `${value.path} (${term.id} ${term.name}) is Factur-X Extended - EN 16931 and XRechnung have no place for it.`,
        });
      }
      continue;
    }
    // A list longer than EN 16931 allows, said once at the list.
    listsAbove(term.path).forEach((list, k) => {
      const max = occurs[depthOf(list) - 1] ?? 0;
      if (!max) return;
      for (const value of values) {
        if (value.indices[k]! < max) continue;
        const listPath = listAt(value.path, k);
        const name = list.split(":").pop();
        report({
          kind: "too-many",
          path: listPath,
          message: `${listPath} has more entries than EN 16931 allows: ${max} (${name}).`,
        });
      }
    });
  }

  // A term EN 16931 requires is missing where its group is there - the group is there for an entry
  // when any term below it has a value there.
  const groups = new Map<string, Set<string>>();
  for (const [field, values] of present) {
    for (const [p, depth] of ANCESTORS.get(field)!) {
      const set = groups.get(p) ?? new Set<string>();
      for (const value of values)
        set.add(entry(modelPathOf(value, field.paths), value.indices, depth));
      groups.set(p, set);
    }
  }
  for (const field of beyond === "unknown" ? [] : FIELDS) {
    const { term } = field;
    // EN 16931's requirements, also for a file below it (a Minimum invoice is told what it lacks); an
    // Extended file is measured by Extended's own.
    const required = (extended ? term.cardinality : term.enCardinality).startsWith("1");
    if (!required || !businessTerm(term) || !(extended || enOccurs(term.path))) continue;
    const parent = parentOf(term);
    const depth = listsAbove(parent).length;
    if (!groups.has(parent)) continue;
    const have = new Set(
      ALTERNATIVES.get(field)!.flatMap((other) =>
        (present.get(other) ?? []).map((v) => entry(modelPathOf(v, other.paths), v.indices, depth)),
      ),
    );
    const mine = entry(field.paths[0]!, [], depth).split("#")[0];
    for (const at of groups.get(parent) ?? []) {
      if (have.has(at) || at.split("#")[0] !== mine) continue;
      const list = at.split("#")[1]!;
      const indices = list ? list.split(",").map(Number) : [];
      let i = 0;
      const path = field.paths[0]!.replace(/\[\]/g, () =>
        i < indices.length ? `[${indices[i++]}]` : "[]",
      );
      report({
        kind: "missing",
        path,
        message: `${path} is missing - ${extended ? "Factur-X Extended" : "EN 16931"} requires it (${term.id} ${term.name}).`,
      });
    }
  }

  // A required group missing as a whole (all lines, the buyer's address), where its parent is there.
  for (const { term, path } of beyond === "unknown" ? [] : GROUPS) {
    const required = (extended ? term.cardinality : term.enCardinality).startsWith("1");
    if (!required || !(extended || enOccurs(term.path))) continue;
    const depth = listsAbove(parentOf(term)).length;
    const have = new Set([...(groups.get(term.path) ?? [])].map((at) => trim(at, depth)));
    for (const at of groups.get(parentOf(term)) ?? []) {
      if (have.has(at) || !path.startsWith(at.split("#")[0]!)) continue;
      report({
        kind: "missing",
        path,
        message: `${path} is missing - ${extended ? "Factur-X Extended" : "EN 16931"} requires it (${term.id} ${term.name}).`,
      });
    }
  }

  // The VAT breakdown is derived, so it is left out above - but a group a received invoice states may
  // carry Extended figures, and those EN 16931 cannot hold either.
  for (const { term, paths } of extended ? [] : PER_CATEGORY_FIELDS) {
    if (enOccurs(term.path)) continue;
    for (const value of paths.flatMap((path) => valuesAt(invoice, path))) {
      report({
        kind: "extended-only",
        path: value.path,
        message: `${value.path} (${term.id} ${term.name}) is Factur-X Extended - EN 16931 and XRechnung have no place for it.`,
      });
    }
  }

  // Extended repeats a price up to its register maximum (0..3); the line's own price is the first.
  const lines = (invoice as { lines?: Record<string, unknown>[] }).lines ?? [];
  for (const [element, { set }] of beyond === "extended" ? Object.entries(OVERFLOW) : []) {
    const kind = set?.kind;
    const max = Number(TERMS.find((t) => t.path === element)?.cardinality.split("..")[1]);
    if (!kind || !Number.isInteger(max)) continue;
    lines.forEach((line, i) => {
      const own = line[FIRST_PRICE[kind]!] === undefined ? 0 : 1;
      const further = (line.additionalPrices as { kind: string }[] | undefined) ?? [];
      if (own + further.filter((p) => p.kind === kind).length <= max) return;
      report({
        kind: "too-many",
        path: `lines[${i}].additionalPrices`,
        message: `lines[${i}] has more ${kind} prices than Factur-X Extended allows: ${max}.`,
      });
    });
  }

  // A further price or tax beyond the first - only Factur-X Extended repeats them.
  for (const [element, { list }] of extended ? [] : Object.entries(OVERFLOW)) {
    for (const value of valuesAt(invoice, list)) {
      report({
        kind: "extended-only",
        path: value.path,
        message: `${value.path} (a further ${element.split(":").pop()}) is Factur-X Extended - EN 16931 and XRechnung hold one.`,
      });
    }
  }
  return problems;
}

/** The invoice holds what EN 16931 and XRechnung cannot: writing it would be invalid or lose data. */
export class NotInProfileError extends Error {
  readonly problems: readonly RegisterProblem[];

  constructor(problems: readonly RegisterProblem[], profile = "en16931") {
    const name = profile === "extended" ? "Factur-X Extended" : "EN 16931 and XRechnung";
    super(`${name} cannot hold:\n${problems.map((p) => `  ${p.message}`).join("\n")}`);
    this.name = "NotInProfileError";
    this.problems = problems;
  }
}

/** Throws `NotInProfileError` for what cannot be written; a missing term is the pre-flight's to say. */
export function refuseOutsideProfile(invoice: object, profile = "en16931"): void {
  const refused = registerProblems(invoice, profile).filter((p) => p.kind !== "missing");
  if (refused.length) throw new NotInProfileError(refused, profile);
}

// Writes a complete model as CII, driven by the same binding the reader reads with: every model
// value goes to the element its term is bound to, every element lands in schema order. Read and
// write cannot drift apart, and a term the binding knows is a term the writer writes.

import { foldSkonto } from "../skonto.ts";
import {
  ADDITIONAL_DOCUMENT,
  ADDITIONAL_TYPES,
  BINDINGS,
  LIST_ELEMENTS,
  OVERFLOW,
  TOLD_APART,
  discriminatorOf,
} from "../model/binding.ts";
import { CII_ORDER, CII_ROOT } from "../model/cii-order.ts";
import type { Invoice } from "../model/invoice.ts";
import { NS } from "../read/detect.ts";
import type { Term } from "../terms.ts";
import { at, node, rootEntries, serialize, type Step, type XmlNode } from "./tree.ts";
import { formatValue } from "./format.ts";

const ROOT = `/${CII_ROOT[0]}`;
const GUIDELINE_ID = `${ROOT}/rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID`;
/** The three blocks of the transaction, required in every profile even when one is empty. */
const HEADER_BLOCKS: ReadonlySet<string> = new Set([
  "ram:ApplicableHeaderTradeAgreement",
  "ram:ApplicableHeaderTradeDelivery",
  "ram:ApplicableHeaderTradeSettlement",
]);
const TAX = /\/ram:(CategoryTradeTax|IncludedTradeTax|AppliedTradeTax|ApplicableTradeTax)$/;
const LINE_DOCUMENT = /ram:SpecifiedLineTradeSettlement\/ram:AdditionalReferencedDocument$/;

/** Invoice fields CII states on every VAT breakdown group: the tax point, the exemption reason. */
const PER_GROUP = new Set(["vatExemptionReasons", "taxPointDate", "taxPointDateCode"]);

interface Target {
  path: string;
  term: Term;
  /** Which of "a | b" this is, when the element holds two terms. */
  option?: number;
}

/** Model path (`lines[].vat.category`) -> where it is written. */
const TARGETS: ReadonlyMap<string, Target[]> = (() => {
  const map = new Map<string, Target[]>();
  for (const [path, rows] of BINDINGS) {
    for (const { term, binding } of rows) {
      if (!("path" in binding)) continue;
      const options = binding.path.split(" | ");
      options.forEach((model, option) => {
        const known = map.get(model) ?? [];
        // Two terms of the register on one element (BT-31 / BT-32) are one place.
        if (known.some((t) => t.path === path)) return;
        const target = options.length > 1 ? { path, term, option } : { path, term };
        map.set(model, [...known, target]);
      });
    }
  }
  return map;
})();

/** The additional-document list -> its TypeCode. */
const TYPE_OF_LIST = new Map(Object.entries(ADDITIONAL_TYPES).map(([code, list]) => [list, code]));

interface OverflowSpec {
  element: string;
  set: Record<string, string>;
  /** model field -> path below the element */
  fields: Map<string, string>;
  /** The owner's fields that write the FIRST occurrence; a further one needs one of them. */
  primary: string[];
}

/** Overflow list -> the elements its entries go to, with the fields that pick one. */
const OVERFLOW_BY_LIST: ReadonlyMap<string, OverflowSpec[]> = (() => {
  const map = new Map<string, OverflowSpec[]>();
  for (const [element, { list, set = {}, fields }] of Object.entries(OVERFLOW)) {
    const owner = `${list.slice(0, list.lastIndexOf("."))}.`;
    const primary = new Set<string>();
    for (const [path, rows] of BINDINGS) {
      if (!path.startsWith(`${element}/`)) continue;
      for (const { binding } of rows) {
        if (!("path" in binding)) continue;
        for (const model of binding.path.split(" | ")) {
          if (model.startsWith(owner)) primary.add(model.slice(owner.length).split(".")[0]!);
        }
      }
    }
    const spec = {
      element,
      set,
      fields: new Map(fields.map(([cii, model]) => [model, cii])),
      primary: [...primary],
    };
    map.set(list, [...(map.get(list) ?? []), spec]);
  }
  return map;
})();

function termAt(path: string): Term {
  const rows = BINDINGS.get(path);
  if (!rows?.length) throw new Error(`no term at ${path}`);
  return rows[0]!.term;
}

/** Every value below `object`: its generic field (`allowancesCharges[].amount`) and list indices. */
function leavesOf(object: Record<string, unknown>): [string, number[], unknown][] {
  const out: [string, number[], unknown][] = [];
  const visit = (value: unknown, path: string, inner: number[]) => {
    if (value === undefined) return;
    if (Array.isArray(value)) value.forEach((v, j) => visit(v, `${path}[]`, [...inner, j]));
    else if (typeof value === "object" && !(value instanceof Uint8Array)) {
      for (const [k, v] of Object.entries(value as object))
        visit(v, path ? `${path}.${k}` : k, inner);
    } else out.push([path, inner, value]);
  };
  visit(object, "", []);
  return out;
}

const listSteps = (generic: string) =>
  generic.split(".").flatMap((_, i, steps) => {
    const prefix = steps.slice(0, i + 1).join(".");
    return prefix.endsWith("[]") ? [prefix] : [];
  });

/** UBL's own syntax, no EN 16931 term (a card's network): CII has no element and needs none. */
const UBL_DETAILS: ReadonlySet<string> = new Set(["payment.means[].card.network"]);

class CiiWriter {
  readonly root = node(CII_ROOT[0]);
  private readonly invoice: Invoice;

  constructor(invoice: Invoice) {
    this.invoice = invoice;
  }

  write(guideline: string): string {
    this.walk(this.invoice, "", []);
    this.put(GUIDELINE_ID, [], guideline);
    // CII requires a project name; EN 16931 has none, so the reference stands in (BT-11).
    const project = this.invoice.project;
    if (project && project.name === undefined) this.place("project.name", [], project.id);
    return serialize(
      this.root,
      CII_ROOT[1],
      CII_ORDER,
      {
        rsm: NS.rsm,
        ram: NS.ram,
        qdt: NS.qdt,
        udt: NS.udt,
      },
      HEADER_BLOCKS,
    );
  }

  /** `indices[k]` is the entry of the k-th list on the way to `value`. */
  private walk(
    value: unknown,
    path: string,
    indices: number[],
    owner?: Record<string, unknown>,
  ): void {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      const overflow = OVERFLOW_BY_LIST.get(`${path}[]`);
      if (overflow) return this.overflow(value, path, indices, overflow, owner);
      value.forEach((item, i) => this.walk(item, `${path}[]`, [...indices, i]));
      return;
    }
    if (typeof value === "object" && !(value instanceof Uint8Array)) {
      const object = value as Record<string, unknown>;
      for (const [key, child] of path ? Object.entries(object) : rootEntries(object)) {
        if (path === "" && PER_GROUP.has(key)) continue;
        this.walk(child, path ? `${path}.${key}` : key, indices, object);
      }
      if (path === "") this.perCategory();
      return;
    }
    this.place(path, indices, value, owner);
  }

  private place(model: string, indices: number[], value: unknown, owner?: Record<string, unknown>) {
    const targets = TARGETS.get(model);
    if (!targets && UBL_DETAILS.has(model)) return;
    if (!targets) throw new Error(`${model} has no place in CII. Write the invoice as UBL.`);
    const target = this.choose(model, targets, owner);
    const lists = listSteps(model).map((list, k) => `${list}#${indices[k]}`);
    this.put(target.path, lists, formatValue(value, target.term.dataType), target);
  }

  /** A party id without a scheme is `ram:ID`, with one `ram:GlobalID`. */
  private choose(model: string, all: Target[], owner?: Record<string, unknown>): Target {
    let targets = all;
    // A group row and the value inside it (ChargeIndicator, udt:Indicator): the value is written.
    const leaves = targets.filter((t) => !targets.some((o) => o.path.startsWith(`${t.path}/`)));
    if (leaves.length === 1) return leaves[0]!;
    targets = leaves;
    if (model.endsWith("identifiers[].id")) {
      const global = owner?.["scheme"] !== undefined;
      return targets.find((t) => t.path.endsWith("/ram:GlobalID") === global)!;
    }
    throw new Error(`${model} has ${targets.length} places in CII and no rule picks one`);
  }

  /**
   * Writes `text` at `path`. Each list element on the way takes the next of `lists` as its
   * occurrence; one left over is the leaf's own (a party's `ram:ID`, which repeats itself).
   */
  private put(
    path: string,
    lists: string[],
    text: string,
    target?: Target,
    forced: Record<string, number> = {},
  ): void {
    // The root is the tree itself.
    const parts = path.split("/").filter(Boolean).slice(1);
    const attribute = parts[parts.length - 1]!.startsWith("@") ? parts.pop()!.slice(1) : undefined;
    const steps: Step[] = [];
    let next = 0;
    let prefix = ROOT;
    for (const [i, name] of parts.entries()) {
      prefix += `/${name}`;
      let occurrence: string | number = 0;
      if (prefix in forced) occurrence = forced[prefix]!;
      else if (LIST_ELEMENTS.has(prefix)) occurrence = lists[next++] ?? 0;
      else if (target?.option !== undefined && TOLD_APART.has(prefix)) occurrence = target.option;
      else if (i === parts.length - 1 && next < lists.length) occurrence = lists[next++]!;
      steps.push({ name, occurrence });
      this.decorate(prefix, steps);
    }
    const el = at(this.root, steps);
    if (attribute) el.attributes.set(attribute, text);
    else el.text = text;
    if (target) this.syntax(path, target, el);
  }

  /** What an element needs beside its value: a tax's type, an additional document's TypeCode. */
  private decorate(prefix: string, steps: Step[]): void {
    if (TAX.test(prefix)) {
      const type = at(this.root, [...steps, { name: "ram:TypeCode", occurrence: 0 }]);
      type.text ??= "VAT";
    }
    const owner = steps[steps.length - 1]!.occurrence;
    if (prefix === ADDITIONAL_DOCUMENT && typeof owner === "string") {
      const code = TYPE_OF_LIST.get(owner.slice(0, owner.lastIndexOf("#")));
      if (code) at(this.root, [...steps, { name: "ram:TypeCode", occurrence: 0 }]).text = code;
    }
    if (LINE_DOCUMENT.test(prefix)) {
      at(this.root, [...steps, { name: "ram:TypeCode", occurrence: 0 }]).text = "130";
    }
  }

  /** The attribute a value implies: a date's format, which of "a | b" an element holds. */
  private syntax(path: string, target: Target, el: XmlNode): void {
    if (target.term.dataType === "D") el.attributes.set("format", "102");
    if (target.option === undefined) return;
    const by = discriminatorOf(path)!;
    const value = by.values[target.option]!;
    const invoice = this.invoice as unknown as Record<string, string>;
    el.attributes.set(by.attribute, by.currency ? invoice[value]! : value);
  }

  /** Further net / gross prices, further taxes: occurrence 1, 2, ... of an element whose first is EN's. */
  private overflow(
    entries: unknown[],
    list: string,
    indices: number[],
    specs: OverflowSpec[],
    owner: Record<string, unknown> | undefined,
  ): void {
    const outer = listSteps(list.slice(0, -2)).map((l, k) => `${l}#${indices[k]}`);
    const seen = new Map<string, number>();
    entries.forEach((entry, i) => {
      const object = entry as Record<string, unknown>;
      const spec = specs.find((e) => Object.entries(e.set).every(([k, v]) => object[k] === v));
      if (!spec) throw new Error(`${list} entry ${i} fits no element in CII`);
      // Occurrence 0 is the owner's own field; without it this entry would be read back as that one.
      if (!spec.primary.some((field) => owner?.[field] !== undefined)) {
        throw new Error(
          `${list} entry ${i} is a further ${spec.element.split(":").pop()}: set ${spec.primary.join(" or ")} first.`,
        );
      }
      const occurrence = (seen.get(spec.element) ?? 0) + 1;
      seen.set(spec.element, occurrence);
      for (const [field, inner, value] of leavesOf(object)) {
        if (field in spec.set) continue;
        const relative = spec.fields.get(field);
        if (!relative)
          throw new Error(`${list}.${field} has no place in CII. Write the invoice as UBL.`);
        const path = `${spec.element}/${relative}`;
        const target = { path, term: termAt(path) };
        const lists = [...outer, ...inner.map((j, k) => `${list}${k}#${j}`)];
        this.put(path, lists, formatValue(value, target.term.dataType), target, {
          [spec.element]: occurrence,
        });
      }
    });
  }

  /** The tax point on every VAT breakdown group, the exemption reason on each group of its category. */
  private perCategory(): void {
    const { taxPointDate, taxPointDateCode, vatExemptionReasons = {} } = this.invoice;
    this.invoice.totals?.vatBreakdown?.forEach((group, j) => {
      const fields: [string, unknown][] = [
        ["taxPointDate", taxPointDate],
        ["taxPointDateCode", taxPointDateCode],
        ...Object.entries(vatExemptionReasons[group.category] ?? {}).map(
          ([field, value]): [string, unknown] => [`vatExemptionReasons.${field}`, value],
        ),
      ];
      for (const [model, value] of fields) {
        const [target] = TARGETS.get(model) ?? [];
        if (!target || value === undefined) continue;
        const text = formatValue(value, target.term.dataType);
        this.put(target.path, [`totals.vatBreakdown[]#${j}`], text, target);
      }
    });
  }
}

/** The complete model as CII. `guideline` is the specification identifier (BT-24). */
export function writeCii(invoice: Invoice, guideline: string): string {
  return new CiiWriter(foldSkonto(invoice)).write(guideline);
}

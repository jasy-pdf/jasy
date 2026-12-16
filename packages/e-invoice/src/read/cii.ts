// CII -> the model, driven by the binding table: every element is looked up by its path, and the
// few places where the path alone does not decide (a type code, a scheme, a currency, a repetition
// beyond EN 16931) are decided here, by name.

import type { Invoice } from "../model/invoice.ts";
import {
  ADDITIONAL_DOCUMENT,
  ADDITIONAL_TYPES,
  BINDINGS,
  LIST_ELEMENTS,
  OVERFLOW,
  PER_CATEGORY,
  type Overflow,
  discriminatorOf,
} from "../model/binding.ts";
import { TERMS } from "../terms.ts";
import { ModelBuilder } from "./builder.ts";
import { NS } from "./detect.ts";
import { valueKind } from "./kinds.ts";
import { currencyProblem, parseValue, VAT_CATEGORIES } from "./values.ts";
import type { ReadExtra, ReadWarning } from "./warnings.ts";
import { attribute, child, type XmlElement } from "./xml.ts";

const PREFIX: Record<string, string> = {
  [NS.rsm]: "rsm",
  [NS.ram]: "ram",
  [NS.udt]: "udt",
  [NS.qdt]: "qdt",
};
const XSI = "http://www.w3.org/2001/XMLSchema-instance";
const KNOWN_PATHS: ReadonlySet<string> = new Set(TERMS.map((t) => t.path));
interface Frame {
  el: XmlElement;
  path: string;
}

export interface CiiRead {
  invoice: Invoice;
  extras: ReadExtra[];
}

export function readCii(root: XmlElement, warnings: ReadWarning[]): CiiRead {
  return new CiiReader(root, warnings).read();
}

class CiiReader {
  private readonly model = new ModelBuilder();
  private readonly extras: ReadExtra[] = [];
  private readonly reported = new Set<XmlElement>();
  private readonly currency: string | undefined;
  private readonly taxCurrency: string | undefined;

  private readonly root: XmlElement;
  private readonly warnings: ReadWarning[];

  constructor(root: XmlElement, warnings: ReadWarning[]) {
    this.root = root;
    this.warnings = warnings;
    const settlement = child(
      child(root, NS.rsm, "SupplyChainTradeTransaction"),
      NS.ram,
      "ApplicableHeaderTradeSettlement",
    );
    this.currency = child(settlement, NS.ram, "InvoiceCurrencyCode")?.text.trim();
    this.taxCurrency = child(settlement, NS.ram, "TaxCurrencyCode")?.text.trim();
  }

  read(): CiiRead {
    this.element(this.root, "/rsm:CrossIndustryInvoice", [], [], undefined);
    const unknown = this.extras.length;
    if (unknown > 0) {
      this.warnings.push({
        code: "extras",
        message: `${unknown} value${unknown === 1 ? "" : "s"} found no place in the model and ${unknown === 1 ? "is" : "are"} kept in extras.`,
      });
    }
    return { invoice: this.model.root as unknown as Invoice, extras: this.extras };
  }

  /** Walks one element. `keys` are the list occurrences above it; `overflow` is set below a repetition beyond EN 16931. */
  private element(
    el: XmlElement,
    path: string,
    stack: Frame[],
    keys: object[],
    overflow: { at: Frame; spec: Overflow } | undefined,
  ): void {
    const frame = { el, path };
    const frames = [...stack, frame];

    // An amount in a currency the invoice does not use is no figure of it: all of it is kept, none placed.
    const currency = el.attributes.find((a) => a.ns === "" && a.name === "currencyID");
    const problem =
      currency &&
      currencyProblem(
        currency.value,
        this.currency,
        this.taxCurrency,
        path.endsWith("/ram:TaxTotalAmount"),
      );
    if (problem) {
      this.warn("invalid-value", `${problem}.`, `${path}/@currencyID`);
      this.unknown(el, path);
      return;
    }
    for (const attr of el.attributes) {
      if (attr.ns === XSI) continue;
      const attrPath = `${path}/@${attr.name}`;
      if (attr.ns === "" && attr.name === "currencyID") continue; // checked above
      if (attr.ns !== "" || !this.value(attrPath, attr.value, el, frames, keys, overflow)) {
        this.extra(attrPath, attr.value, el);
      }
    }

    if (el.children.length === 0) {
      if (
        path !== "/rsm:CrossIndustryInvoice" &&
        !this.value(path, el.text, el, frames, keys, overflow)
      ) {
        if (!KNOWN_PATHS.has(path) || el.text.trim()) this.extra(path, el.text, el);
      }
      return;
    }
    if (el.text.trim()) this.extra(path, el.text, el);

    const seen = new Map<string, number>();
    for (const kid of el.children) {
      const prefix = PREFIX[kid.ns];
      const kidPath = `${path}/${prefix ?? kid.prefix}:${kid.name}`;
      if (!prefix || !KNOWN_PATHS.has(kidPath)) {
        this.unknown(kid, kidPath);
        continue;
      }
      const index = seen.get(kidPath) ?? 0;
      seen.set(kidPath, index + 1);

      const spec = OVERFLOW[kidPath];
      if (spec && index > 0) {
        this.element(kid, kidPath, frames, [...keys, kid], {
          at: { el: kid, path: kidPath },
          spec,
        });
      } else {
        const listed = LIST_ELEMENTS.has(kidPath) ? [...keys, kid] : keys;
        this.element(kid, kidPath, frames, listed, overflow);
      }
    }
  }

  /** Places one value; `false` when no register row takes it. */
  private value(
    path: string,
    raw: string,
    el: XmlElement,
    frames: Frame[],
    keys: object[],
    overflow: { at: Frame; spec: Overflow } | undefined,
  ): boolean {
    const rows = BINDINGS.get(path);
    if (!rows) return false;
    const bound = rows.filter((row) => "path" in row.binding);
    // Below a repetition every row is data: the tax type of a further tax is not "VAT".
    if (bound.length === 0 && !overflow) return true;

    let target: string | undefined;
    let term = rows[0]!.term;
    if (overflow) {
      const relative = path.slice(overflow.at.path.length + 1);
      const field = overflow.spec.fields.find(([cii]) => cii === relative)?.[1];
      // Fixed syntax (a tax type that is always VAT) is consumed here as on the first occurrence.
      if (!field) return bound.length === 0;
      for (const [name, fixed] of Object.entries(overflow.spec.set ?? {})) {
        this.model.set(`${overflow.spec.list}.${name}`, keys, fixed);
      }
      target = `${overflow.spec.list}.${field}`;
    } else if (path.startsWith(`${ADDITIONAL_DOCUMENT}/`)) {
      const owner = frames.find((f) => f.path === ADDITIONAL_DOCUMENT)!.el;
      const code = child(owner, NS.ram, "TypeCode")?.text.trim() ?? "";
      const list = ADDITIONAL_TYPES[code];
      if (!list) {
        if (!this.reported.has(owner)) {
          this.reported.add(owner);
          this.warn(
            "invalid-value",
            `An additional document has type code "${code}"; EN 16931 knows 916 (supporting document), 50 (tender) and 130 (invoiced object).`,
            path,
          );
        }
        return false;
      }
      const row = bound.find((r) => "path" in r.binding && r.binding.path.startsWith(`${list}.`));
      if (!row || !("path" in row.binding)) return false;
      term = row.term;
      target = row.binding.path;
    } else {
      target = this.alternative((bound[0]!.binding as { path: string }).path, path, el);
      if (!target) return false;
    }

    let perCategory = false;
    if (path.startsWith(`${PER_CATEGORY}/`) && !target.startsWith("totals.")) {
      perCategory = true;
      if (target.startsWith("vatExemptionReasons.")) {
        const group = frames.find((f) => f.path === PER_CATEGORY)!.el;
        const category = child(group, NS.ram, "CategoryCode")?.text.trim();
        if (!category || !VAT_CATEGORIES.has(category)) return false; // a key, so only a known code
        target = target.replace("vatExemptionReasons.", `vatExemptionReasons.${category}.`);
      }
    }

    const parsed = parseValue(valueKind(term, target), raw, attribute(el, "format"));
    if ("problem" in parsed) {
      this.warn("invalid-value", `${term.id} (${term.name}): ${parsed.problem}.`, path);
      return false;
    }
    // A party id without a scheme (ram:ID, 0..1) shares one list with the repeatable GlobalID: the
    // element itself is its entry.
    const lists = target.split("[].").length - 1;
    const occurrences = keys.length < lists ? [...keys, el] : keys;
    if (this.model.set(target, occurrences, parsed.value)) return true;

    const before = this.model.get(target);
    if (perCategory && before === parsed.value) return true;
    this.warn(
      perCategory ? "vat-group-conflict" : "duplicate-term",
      perCategory
        ? `${term.id} (${term.name}) differs between two VAT breakdown groups; the first is kept.`
        : `${term.id} (${term.name}) occurs again where EN 16931 and Factur-X allow it once; the first is kept.`,
      path,
    );
    return false;
  }

  /** "a | b": two terms on one element, told apart by an attribute. */
  private alternative(target: string, path: string, el: XmlElement): string | undefined {
    const options = target.split(" | ");
    if (options.length === 1) return target;
    const by = discriminatorOf(path);
    if (!by) throw new Error(`no rule tells apart ${target} at ${path}`);
    const value = attribute(el, by.attribute);
    if (by.currency) {
      // An amount in a third currency is reported where the attribute is read; it counts as BT-110.
      return value !== this.currency && value === this.taxCurrency ? options[1] : options[0];
    }
    const index = by.values.indexOf(value ?? "");
    return index < 0 ? undefined : options[index];
  }

  /** An element no standard defines: every value in it goes to extras. */
  private unknown(el: XmlElement, path: string): void {
    for (const attr of el.attributes) this.extra(`${path}/@${attr.name}`, attr.value, el);
    // Its own text too, not only its children's: mixed content is still content.
    if (el.children.length === 0 || el.text.trim()) this.extra(path, el.text, el);
    if (el.children.length === 0) return;
    for (const kid of el.children)
      this.unknown(kid, `${path}/${PREFIX[kid.ns] ?? kid.prefix}:${kid.name}`);
  }

  private extra(path: string, value: string, el: XmlElement): void {
    this.extras.push({ path, value, line: el.line });
  }

  private warn(code: ReadWarning["code"], message: string, path: string): void {
    this.warnings.push({ code, message, path });
  }
}

// Writes a complete model as UBL, driven by `ubl-binding.ts` like the reader, every element in schema
// order. What UBL needs beyond a path - a tax scheme, a currency, a type code, the note's subject
// prefix, the creditor id on the seller - mirrors the reader's rules in `read/ubl.ts`.

import { DIRECT_DEBIT_CODES } from "../model/payment.ts";
import { foldSkonto } from "../skonto.ts";
import { BINDINGS } from "../model/binding.ts";
import { UBL_ORDER, UBL_ROOT } from "../model/ubl-order.ts";
import type { Invoice } from "../model/invoice.ts";
import {
  NO_NETWORK,
  SEPA_CREDITOR_SCHEME,
  UBL_ADDITIONAL,
  UBL_FIELDS,
  UBL_LIST_ELEMENTS,
  UBL_SINGLE_ENTRY,
} from "../model/ubl-binding.ts";
import { NS } from "../read/detect.ts";
import { dataTypeOf, formatValue } from "./format.ts";
import { at, node, rootEntries, serialize, type Step, type XmlNode } from "./tree.ts";

const R = "/Invoice";
const LINE = `${R}/cac:InvoiceLine`;
const SUB_LINE = "cac:SubInvoiceLine";
const MEANS = `${R}/cac:PaymentMeans`;
const TAX_TOTAL = `${R}/cac:TaxTotal`;
const TAX_CATEGORY = /\/cac:(TaxCategory|ClassifiedTaxCategory)$/;
const PARTY_TAX_SCHEME = /\/cac:PartyTaxScheme$/;
const LINE_DOCUMENT = `${LINE}/cac:DocumentReference`;
const CARD = `${MEANS}/cac:CardAccount`;
const SELLER_ID = `${R}/cac:AccountingSupplierParty/cac:Party/cac:PartyIdentification/cbc:ID`;
/** BT-31 / BT-32: the tax scheme tells the VAT id from the tax number. */
const TAX_SCHEMES = ["VAT", "FC"];
/**
 * Factur-X's own details of an EN term (the register's `-0` / `-1` rows: a contact's department, the
 * project name, the gross price's base quantity). EN 16931's UBL binding has no element for them.
 */
const CII_DETAILS: ReadonlySet<string> = new Set(
  [...BINDINGS.values()].flatMap((rows) =>
    rows.flatMap(({ term, binding }) =>
      "path" in binding && /-\d+$/.test(term.id) ? binding.path.split(" | ") : [],
    ),
  ),
);
/** Written in a final pass: per category, per payment means, on the seller. */
const LATER = new Set([
  "vatExemptionReasons",
  "payment.reference",
  "payment.creditorId",
  "payment.terms[].mandateReference",
  "notes[].subjectCode",
  "lines[].parentId",
]);

interface Target {
  path: string;
  /** Which of "a | b" this is, when one element holds two fields told apart by a sibling. */
  option?: number;
}

/** Model path -> its UBL place; the first the binding names when it names more than one. */
const TARGETS: ReadonlyMap<string, Target> = (() => {
  const map = new Map<string, Target>();
  for (const [path, field] of UBL_FIELDS) {
    const options = field.split(" | ");
    options.forEach((model, option) => {
      if (map.has(model)) return;
      // An IBAN or an account number share one element without a sibling to tell them apart.
      const toldApart = options.length > 1 && !model.includes(".account.");
      map.set(model, toldApart ? { path, option } : { path });
    });
  }
  for (const [code, { id, scheme }] of Object.entries(UBL_ADDITIONAL.byType)) {
    if (code !== "130") continue;
    map.set(id, { path: `${UBL_ADDITIONAL.element}/cbc:ID` });
    if (scheme) map.set(scheme, { path: `${UBL_ADDITIONAL.element}/cbc:ID/@schemeID` });
  }
  return map;
})();

const listSteps = (generic: string) =>
  generic.split(".").flatMap((_, i, steps) => {
    const prefix = steps.slice(0, i + 1).join(".");
    return prefix.endsWith("[]") ? [prefix] : [];
  });

class UblWriter {
  readonly root = node(UBL_ROOT[0]);
  private readonly invoice: Invoice;
  /** Line index -> the indices of its parent lines, outermost first (XRechnung's sub lines). */
  private readonly ancestry: number[][];

  constructor(invoice: Invoice) {
    this.invoice = invoice;
    const index = new Map(invoice.lines.map((line, i) => [line.id, i]));
    const parents = (i: number): number[] => {
      const parent = invoice.lines[i]!.parentId;
      const p = parent === undefined ? undefined : index.get(parent);
      if (parent !== undefined && p === undefined) {
        throw new Error(`lines[${i}].parentId ${parent} names no line.`);
      }
      return p === undefined ? [] : [...parents(p), p];
    };
    this.ancestry = invoice.lines.map((_, i) => parents(i));
  }

  write(guideline: string): string {
    const terms = this.invoice.payment?.terms ?? [];
    if (terms.length > 1) {
      throw new Error(
        `UBL holds one set of payment terms (BT-20), this invoice has ${terms.length}. Write it as CII, or merge them.`,
      );
    }
    this.walk(this.invoice, "", []);
    this.put(`${R}/cbc:CustomizationID`, [], guideline);
    this.notes();
    this.perCategory();
    this.perMeans();
    this.creditor();
    return serialize(this.root, UBL_ROOT[1], UBL_ORDER, {
      "": NS.ublInvoice,
      cac: NS.cac,
      cbc: NS.cbc,
    });
  }

  private walk(value: unknown, path: string, indices: number[]): void {
    if (value === undefined || LATER.has(path)) return;
    if (Array.isArray(value)) {
      value.forEach((item, i) => this.walk(item, `${path}[]`, [...indices, i]));
      return;
    }
    if (typeof value === "object" && !(value instanceof Uint8Array)) {
      const object = value as Record<string, unknown>;
      for (const [key, child] of path ? Object.entries(object) : rootEntries(object)) {
        this.walk(child, path ? `${path}.${key}` : key, indices);
      }
      return;
    }
    this.place(path, indices, value);
  }

  private place(model: string, indices: number[], value: unknown, extra: string[] = []): void {
    const target = TARGETS.get(model);
    if (!target && CII_DETAILS.has(model)) return;
    if (!target) throw new Error(`${model} has no place in UBL. Write the invoice as CII.`);
    // UBL keeps EN's one set of payment terms in elements that are no list.
    const lists = [
      ...listSteps(model)
        .map((list, k) => `${list}#${indices[k]}`)
        .filter((key) => !UBL_SINGLE_ENTRY.has(key.slice(0, key.lastIndexOf("#")))),
      ...extra,
    ];
    // UBL states the gross price only as the base of the first price discount.
    if (model === "lines[].grossPrice.amount")
      lists.push("lines[].grossPrice.allowancesCharges[]#0");
    let path = target.path;
    if (model.startsWith("lines[]")) {
      const chain = this.ancestry[indices[0]!]!;
      path = path.replace(LINE, LINE + `/${SUB_LINE}`.repeat(chain.length));
      lists.splice(0, 0, ...chain.map((i) => `lines[]#${i}`));
    }
    const dataType = dataTypeOf(model);
    const el = this.put(path, lists, formatValue(value, dataType, "iso"), target.option);
    if (dataType === "A" || dataType === "U") {
      const taxCurrency = model === "taxTotalInTaxCurrency";
      el.attributes.set(
        "currencyID",
        taxCurrency ? this.invoice.taxCurrency! : this.invoice.currency,
      );
    }
  }

  /** Writes `text` at `path`; each list element on the way takes the next of `lists`. */
  private put(path: string, lists: string[], text: string, option?: number): XmlNode {
    const parts = path.split("/").filter(Boolean).slice(1);
    const attribute = parts[parts.length - 1]!.startsWith("@") ? parts.pop()!.slice(1) : undefined;
    const steps: Step[] = [];
    let next = 0;
    let prefix = R;
    let readAs = R;
    for (const name of parts) {
      prefix += `/${name}`;
      if (name !== SUB_LINE) readAs += `/${name}`;
      let occurrence: string | number = 0;
      if (name === SUB_LINE || UBL_LIST_ELEMENTS.has(readAs)) occurrence = lists[next++] ?? 0;
      else if (option !== undefined && (PARTY_TAX_SCHEME.test(prefix) || prefix === TAX_TOTAL)) {
        occurrence = option;
      }
      steps.push({ name, occurrence });
      this.decorate(readAs, steps, occurrence);
    }
    const el = at(this.root, steps);
    if (attribute) el.attributes.set(attribute, text);
    else el.text = text;
    return el;
  }

  /** What an element needs beside its values: its tax scheme, its document type code. */
  private decorate(path: string, steps: Step[], occurrence: string | number): void {
    const set = (child: string[], text: string) =>
      (at(this.root, [...steps, ...child.map((name) => ({ name, occurrence: 0 }))]).text = text);
    if (TAX_CATEGORY.test(path)) set(["cac:TaxScheme", "cbc:ID"], "VAT");
    if (PARTY_TAX_SCHEME.test(path)) {
      set(["cac:TaxScheme", "cbc:ID"], TAX_SCHEMES[occurrence as number] ?? "VAT");
    }
    if (path === LINE_DOCUMENT) set(["cbc:DocumentTypeCode"], "130");
    // UBL requires a card's network; EN 16931 has no term for it.
    if (path === CARD)
      at(this.root, [...steps, { name: "cbc:NetworkID", occurrence: 0 }]).text ??= NO_NETWORK;
    if (path === UBL_ADDITIONAL.element && String(occurrence).startsWith("invoicedObjects[]")) {
      set(["cbc:DocumentTypeCode"], "130");
    }
  }

  /** BT-21 has no element in UBL; the binding puts it before the note: `#AAI#text`. */
  private notes(): void {
    this.invoice.notes?.forEach((note, i) => {
      if (note.subjectCode === undefined) return;
      const el = this.put(`${R}/cbc:Note`, [`notes[]#${i}`], "");
      el.text = `#${note.subjectCode}#${note.text}`;
    });
  }

  /** The exemption reason of a category, on each tax subtotal of it. */
  private perCategory(): void {
    const reasons = this.invoice.vatExemptionReasons ?? {};
    this.invoice.totals?.vatBreakdown?.forEach((group, j) => {
      for (const [field, value] of Object.entries(reasons[group.category] ?? {})) {
        if (value !== undefined) {
          this.place(`vatExemptionReasons.${field}`, [], value, [`totals.vatBreakdown[]#${j}`]);
        }
      }
    });
  }

  /** BT-83 on every payment means, the mandate (BT-89) on the one it debits. */
  private perMeans(): void {
    const payment = this.invoice.payment;
    const means = payment?.means ?? [];
    const mandate = payment?.terms?.[0]?.mandateReference;
    if (!means.length) {
      if (payment?.reference === undefined && mandate === undefined) return;
      throw new Error(
        "UBL states the payment reference and the mandate in a payment means (BG-16).",
      );
    }
    means.forEach((_, i) => {
      if (payment?.reference !== undefined)
        this.place("payment.reference", [], payment.reference, [`payment.means[]#${i}`]);
    });
    if (mandate !== undefined) {
      const debit = [
        means.findIndex((m) => m.debitedAccount),
        means.findIndex((m) => DIRECT_DEBIT_CODES.has(m.code)),
        means.length === 1 ? 0 : -1,
      ].find((i) => i !== -1);
      if (debit === undefined) {
        throw new Error(
          "UBL states the mandate (BT-89) in the direct debit it belongs to: give that payment means code 49 or 59, or its debited account.",
        );
      }
      this.place("payment.terms[].mandateReference", [0], mandate, [`payment.means[]#${debit}`]);
    }
  }

  /** BT-90 is a PartyIdentification of the seller, scheme SEPA, after its own identifiers. */
  private creditor(): void {
    const id = this.invoice.payment?.creditorId;
    if (id === undefined) return;
    const el = this.put(SELLER_ID, ["payment.creditorId"], id);
    el.attributes.set("schemeID", SEPA_CREDITOR_SCHEME);
  }
}

/** The complete model as a UBL Invoice. `guideline` is the specification identifier (BT-24). */
export function writeUbl(invoice: Invoice, guideline: string): string {
  return new UblWriter(foldSkonto(invoice)).write(guideline);
}

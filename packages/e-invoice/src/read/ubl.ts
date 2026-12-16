// UBL -> the model, driven by `ubl-binding.ts`. The places where UBL needs more than a path to decide
// (a tax scheme, a currency, a type code, an IBAN or not, a note's subject prefix) are named here.

import type { Invoice } from "../model/invoice.ts";
import {
  invoicePath,
  NO_NETWORK,
  SEPA_CREDITOR_SCHEME,
  UBL_ADDITIONAL,
  UBL_FIELDS,
  UBL_LIST_ELEMENTS,
  UBL_SINGLE_ENTRY,
  UBL_SUB_LINE,
  UBL_SYNTAX,
} from "../model/ubl-binding.ts";
import { ModelBuilder } from "./builder.ts";
import { NS } from "./detect.ts";
import { kindOfField } from "./kinds.ts";
import { currencyProblem, parseValue, VAT_CATEGORIES } from "./values.ts";
import type { ReadExtra, ReadWarning } from "./warnings.ts";
import { attribute, child, type XmlElement } from "./xml.ts";

const PREFIX: Record<string, string> = { [NS.cac]: "cac", [NS.cbc]: "cbc" };
const XSI = "http://www.w3.org/2001/XMLSchema-instance";
const LINE = "/Invoice/cac:InvoiceLine";
const CARD_NETWORK = "/Invoice/cac:PaymentMeans/cac:CardAccount/cbc:NetworkID";
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
/** BT-21 has no UBL element; the binding puts it before the note text: `#AAI#text`. */
const NOTE_SUBJECT = /^#([A-Z]{3})#/;
/** Fields UBL repeats where the model keeps one value: repeated equal, they are one value. */
const SAME_AGAIN = ["vatExemptionReasons.", "payment.reference"];
const ONE_TERMS_ENTRY = {};

export interface UblRead {
  invoice: Invoice;
  extras: ReadExtra[];
}

export function readUbl(root: XmlElement, warnings: ReadWarning[]): UblRead {
  return new UblReader(root, warnings).read();
}

class UblReader {
  private readonly model = new ModelBuilder();
  private readonly extras: ReadExtra[] = [];
  private readonly root: XmlElement;
  private readonly warnings: ReadWarning[];
  private readonly currency: string | undefined;
  private readonly taxCurrency: string | undefined;

  constructor(root: XmlElement, warnings: ReadWarning[]) {
    this.root = root;
    this.warnings = warnings;
    this.currency = child(root, NS.cbc, "DocumentCurrencyCode")?.text.trim();
    this.taxCurrency = child(root, NS.cbc, "TaxCurrencyCode")?.text.trim();
  }

  read(): UblRead {
    this.element(this.root, invoicePath(`/${this.root.name}`), undefined, []);
    const count = this.extras.length;
    if (count > 0) {
      this.warnings.push({
        code: "extras",
        message: `${count} value${count === 1 ? "" : "s"} found no place in the model and ${count === 1 ? "is" : "are"} kept in extras.`,
      });
    }
    return { invoice: this.model.root as unknown as Invoice, extras: this.extras };
  }

  /** `lists` are the elements above that are one list entry each, outermost first. */
  private element(
    el: XmlElement,
    path: string,
    parent: XmlElement | undefined,
    lists: XmlElement[],
  ): void {
    // An amount in a currency the invoice does not use is no figure of it: all of it is kept, none placed.
    const currency = el.attributes.find((a) => a.ns === "" && a.name === "currencyID");
    const problem =
      currency &&
      currencyProblem(
        currency.value,
        this.currency,
        this.taxCurrency,
        path === "/Invoice/cac:TaxTotal/cbc:TaxAmount",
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
      if (attr.ns !== "" || !this.value(attrPath, attr.value, el, parent, lists)) {
        this.extra(attrPath, attr.value, el);
      }
    }
    if (el.children.length === 0) {
      if (el !== this.root && !this.value(path, el.text, el, parent, lists)) {
        this.extra(path, el.text, el);
      }
      return;
    }
    if (el.text.trim()) this.extra(path, el.text, el);

    for (const kid of el.children) {
      const prefix = PREFIX[kid.ns];
      if (prefix === "cac" && kid.name === UBL_SUB_LINE.slice(4) && path === LINE) {
        this.subLine(kid, el);
        continue;
      }
      const kidPath = invoicePath(`${path}/${prefix ?? kid.prefix}:${kid.name}`);
      if (!prefix) {
        this.unknown(kid, kidPath);
        continue;
      }
      this.element(kid, kidPath, el, UBL_LIST_ELEMENTS.has(kidPath) ? [...lists, kid] : lists);
    }
  }

  /** XRechnung's sub invoice line: a line of its own, pointing at the line it belongs to. */
  private subLine(sub: XmlElement, line: XmlElement): void {
    // As the line's own id is read: the text as written, so the two match.
    const parentId = child(line, NS.cbc, "ID")?.text;
    if (parentId?.trim()) this.model.set("lines[].parentId", [sub], parentId);
    this.element(sub, LINE, line, [sub]);
  }

  /** Places one value; `false` when it has no place. */
  private value(
    path: string,
    raw: string,
    el: XmlElement,
    parent: XmlElement | undefined,
    lists: XmlElement[],
  ): boolean {
    if (UBL_SYNTAX.has(path)) return true;
    if (path === CARD_NETWORK && raw.trim() === NO_NETWORK) return true;

    const special = this.additional(path, lists);
    if (special === null) return false;
    let target = special ?? UBL_FIELDS.get(path);
    if (target === undefined) return false;

    const creditor = this.creditor(path, el);
    if (creditor !== undefined) {
      if (creditor === "") return true;
      target = creditor;
    }

    target = this.alternative(target, raw, el, parent);
    if (target === "notes[].text") {
      const subject = NOTE_SUBJECT.exec(raw);
      if (subject) {
        this.set("notes[].subjectCode", subject[1]!, lists, el, path);
        raw = raw.slice(subject[0].length);
      }
    }
    if (target.startsWith("vatExemptionReasons.")) {
      const category = child(parent, NS.cbc, "ID")?.text.trim();
      if (!category || !VAT_CATEGORIES.has(category)) return false; // a key, so only a known code
      target = target.replace("vatExemptionReasons.", `vatExemptionReasons.${category}.`);
    }

    const parsed = parseValue(kindOfField(target) ?? "text", raw, "iso");
    if ("problem" in parsed) {
      this.warn("invalid-value", `${path.split("/").pop()}: ${parsed.problem}.`, path);
      return false;
    }
    return this.set(target, parsed.value, lists, el, path);
  }

  private set(
    target: string,
    value: unknown,
    lists: XmlElement[],
    el: XmlElement,
    path: string,
  ): boolean {
    // Pair each `[]` of the target with its element, innermost lists last; payment terms are one entry.
    const keys: object[] = [];
    let next = 0;
    let prefix = "";
    for (const step of target.split(".").slice(0, -1)) {
      prefix = prefix ? `${prefix}.${step}` : step;
      if (!step.endsWith("[]")) continue;
      keys.push(UBL_SINGLE_ENTRY.has(prefix) ? ONE_TERMS_ENTRY : (lists[next++] ?? el));
    }
    if (this.model.set(target, keys, value)) return true;
    if (SAME_AGAIN.some((field) => target.startsWith(field)) && this.model.get(target) === value) {
      return true;
    }
    this.warn(
      "duplicate-term",
      `${path.split("/").pop()} occurs again where EN 16931 allows it once; the first is kept.`,
      path,
    );
    return false;
  }

  /**
   * An AdditionalDocumentReference of type 130 is an invoiced object, of type 50 a project; any
   * other is a supporting document. `null`: the value has no place in what the type makes it.
   */
  private additional(path: string, lists: XmlElement[]): string | null | undefined {
    const base = UBL_ADDITIONAL.element;
    if (!path.startsWith(`${base}/`)) return undefined;
    const doc = lists.find((el) => el.name === "AdditionalDocumentReference");
    const special =
      UBL_ADDITIONAL.byType[child(doc, NS.cbc, "DocumentTypeCode")?.text.trim() ?? ""];
    if (!special) return undefined;
    if (path === `${base}/cbc:ID`) return special.id;
    if (path === `${base}/cbc:ID/@schemeID`) return special.scheme ?? null;
    return null;
  }

  /** BT-90: a seller's or payee's PartyIdentification with scheme SEPA is the creditor id. */
  private creditor(path: string, el: XmlElement): string | undefined {
    if (
      !/\/cac:(AccountingSupplierParty\/cac:Party|PayeeParty)\/cac:PartyIdentification\/cbc:ID(\/@schemeID)?$/.test(
        path,
      )
    ) {
      return undefined;
    }
    if (attribute(el, "schemeID") !== SEPA_CREDITOR_SCHEME) return undefined;
    return path.endsWith("/@schemeID") ? "" : "payment.creditorId";
  }

  /** "a | b": one element, two fields. */
  private alternative(
    target: string,
    raw: string,
    el: XmlElement,
    parent: XmlElement | undefined,
  ): string {
    const options = target.split(" | ");
    if (options.length === 1) return target;
    if (options[1]!.endsWith(".taxNumber")) {
      const scheme = child(child(parent, NS.cac, "TaxScheme"), NS.cbc, "ID")?.text.trim();
      return scheme === "VAT" ? options[0]! : options[1]!;
    }
    if (options[0] === "totals.taxTotal") {
      const currency = attribute(el, "currencyID");
      return currency && currency !== this.currency && currency === this.taxCurrency
        ? options[1]!
        : options[0]!;
    }
    if (options[0]!.endsWith(".account.iban")) {
      return IBAN.test(raw.replace(/\s/g, "")) ? options[0]! : options[1]!;
    }
    throw new Error(`no rule tells apart ${target}`);
  }

  private unknown(el: XmlElement, path: string): void {
    for (const attr of el.attributes) this.extra(`${path}/@${attr.name}`, attr.value, el);
    // Its own text too, not only its children's: mixed content is still content.
    if (el.children.length === 0 || el.text.trim()) this.extra(path, el.text, el);
    if (el.children.length === 0) return;
    for (const kid of el.children) {
      this.unknown(kid, `${path}/${PREFIX[kid.ns] ?? kid.prefix}:${kid.name}`);
    }
  }

  private extra(path: string, value: string, el: XmlElement): void {
    this.extras.push({ path, value, line: el.line });
  }

  private warn(code: ReadWarning["code"], message: string, path: string): void {
    this.warnings.push({ code, message, path });
  }
}

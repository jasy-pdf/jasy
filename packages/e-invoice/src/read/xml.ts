import { XmlSyntaxError } from "./errors.ts";

/**
 * A strict, namespace-aware XML reader for invoice files.
 *
 * Strict on purpose, unlike the forgiving SVG reader in `@jasy/pdf`: a mismatched tag in an invoice
 * is a damaged legal document, and guessing what was meant is how an amount lands in the wrong
 * field. Every element is identified by its namespace URI and local name, never by the prefix a
 * producer happened to choose.
 *
 * Out of scope, refused by name: a DTD (an invoice never needs one, and entity expansion is an
 * attack surface), and entity references other than the five predefined ones and numeric ones.
 */

export interface XmlAttribute {
  /** Namespace URI; "" for an unprefixed attribute (attributes never take the default namespace). */
  ns: string;
  name: string;
  value: string;
}

export interface XmlElement {
  /** Namespace URI; "" when the element is in no namespace. */
  ns: string;
  /** Local name, without prefix. */
  name: string;
  /** The prefix as written, only for messages - never for matching. */
  prefix: string;
  attributes: XmlAttribute[];
  children: XmlElement[];
  /** The element's own character data, CDATA included, entities resolved, untrimmed. */
  text: string;
  line: number;
  column: number;
}

const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

const PREDEFINED = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

/** Far beyond any invoice, well within the stack the recursive reader and its consumers need. */
const MAX_DEPTH = 512;

// XML 1.0 (5th ed.) Name without the colon (QNames are split on it), by code point: astral too.
const NAME_START =
  "A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D" +
  "\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}";
const NC_NAME = new RegExp(
  `^[${NAME_START}][${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$`,
  "u",
);

interface RawElement {
  qname: string;
  rawAttributes: [string, string][];
  scope: Map<string, string>;
  children: RawElement[];
  text: string;
  offset: number;
}

/** Parses a whole document and returns its single root element. */
export function parseXmlDocument(source: string): XmlElement {
  const reader = new Reader(source);
  return reader.document();
}

class Reader {
  private i = 0;
  private lineStarts: number[] | undefined;

  private readonly src: string;

  constructor(src: string) {
    // End-of-line handling (XML 1.0, 2.11): CRLF and a lone CR are a line feed, before anything else.
    this.src = src.replace(/\r\n?/g, "\n");
    if (src.charCodeAt(0) === 0xfeff) this.i = 1;
  }

  document(): XmlElement {
    this.prolog();
    if (this.i >= this.src.length || this.src[this.i] !== "<") {
      this.fail("the document has no root element", this.i);
    }
    const root = this.element(new Map([["xml", XML_NS]]), 1);
    this.misc();
    if (this.i < this.src.length) this.fail("content after the root element", this.i);
    return this.resolve(root);
  }

  private prolog(): void {
    if (this.src.startsWith("<?xml", this.i) && /\s/.test(this.src[this.i + 5] ?? "")) {
      const end = this.src.indexOf("?>", this.i);
      if (end === -1) this.fail("unterminated XML declaration", this.i);
      this.i = end + 2;
    }
    this.misc();
  }

  /** Comments, processing instructions and whitespace, the only things allowed around the root. */
  private misc(): void {
    for (;;) {
      this.skipSpace();
      if (this.src.startsWith("<!--", this.i)) this.comment();
      else if (this.src.startsWith("<?", this.i)) this.pi();
      else if (this.src.startsWith("<!DOCTYPE", this.i)) {
        this.fail("a DTD is not allowed in an invoice", this.i);
      } else return;
    }
  }

  private element(parentScope: Map<string, string>, depth: number): RawElement {
    const offset = this.i;
    if (depth > MAX_DEPTH) this.fail(`elements nested deeper than ${MAX_DEPTH}`, offset);
    this.i++; // <
    const qname = this.name();
    const rawAttributes: [string, string][] = [];
    for (;;) {
      const hadSpace = this.skipSpace();
      const ch = this.src[this.i];
      if (ch === ">" || ch === "/") break;
      if (ch === undefined) this.fail(`unterminated start tag <${qname}>`, offset);
      if (!hadSpace) this.fail("attributes must be separated by whitespace", this.i);
      const at = this.i;
      const attrName = this.name();
      this.skipSpace();
      if (this.src[this.i] !== "=") this.fail(`attribute ${attrName} has no value`, at);
      this.i++;
      this.skipSpace();
      const value = this.attributeValue();
      if (rawAttributes.some(([n]) => n === attrName)) {
        this.fail(`duplicate attribute ${attrName}`, at);
      }
      rawAttributes.push([attrName, value]);
    }

    const scope = this.namespaces(parentScope, rawAttributes, offset);
    const el: RawElement = { qname, rawAttributes, scope, children: [], text: "", offset };

    if (this.src[this.i] === "/") {
      if (this.src[this.i + 1] !== ">") this.fail("expected '>' after '/'", this.i);
      this.i += 2;
      return el;
    }
    this.i++; // >
    this.content(el, depth);
    return el;
  }

  private content(el: RawElement, depth: number): void {
    for (;;) {
      const lt = this.src.indexOf("<", this.i);
      if (lt === -1) this.fail(`element <${el.qname}> is never closed`, el.offset);
      if (lt > this.i) el.text += this.charData(this.i, lt);
      this.i = lt;
      if (this.src.startsWith("</", this.i)) {
        const at = this.i;
        this.i += 2;
        const name = this.name();
        this.skipSpace();
        if (this.src[this.i] !== ">") this.fail(`malformed end tag </${name}`, at);
        this.i++;
        if (name !== el.qname) {
          this.fail(`end tag </${name}> does not match <${el.qname}>`, at);
        }
        return;
      }
      if (this.src.startsWith("<!--", this.i)) this.comment();
      else if (this.src.startsWith("<![CDATA[", this.i)) {
        const end = this.src.indexOf("]]>", this.i + 9);
        if (end === -1) this.fail("unterminated CDATA section", this.i);
        el.text += this.characters(this.src.slice(this.i + 9, end), this.i + 9);
        this.i = end + 3;
      } else if (this.src.startsWith("<?", this.i)) this.pi();
      else if (this.src.startsWith("<!", this.i))
        this.fail("unexpected markup declaration", this.i);
      else el.children.push(this.element(el.scope, depth + 1));
    }
  }

  /** Character data between `from` and `to`, entities resolved; a raw `]]>` is not allowed. */
  private charData(from: number, to: number): string {
    const raw = this.src.slice(from, to);
    const bad = raw.indexOf("]]>");
    if (bad !== -1) this.fail("']]>' is not allowed in text", from + bad);
    return this.entities(raw, from);
  }

  private attributeValue(): string {
    const quote = this.src[this.i];
    if (quote !== '"' && quote !== "'") this.fail("attribute value must be quoted", this.i);
    const start = this.i + 1;
    const end = this.src.indexOf(quote, start);
    if (end === -1) this.fail("unterminated attribute value", this.i);
    const raw = this.src.slice(start, end);
    const lt = raw.indexOf("<");
    if (lt !== -1) this.fail("'<' is not allowed in an attribute value", start + lt);
    this.i = end + 1;
    // Attribute-value normalization: each whitespace character becomes a space (XML 1.0, 3.3.3).
    return this.entities(raw.replace(/[\t\n\r]/g, " "), start);
  }

  /** Refuses what XML forbids anywhere, CDATA included. */
  private characters(raw: string, at: number): string {
    const control = raw.search(/[^\t\n\r\u0020-\uFFFD]/);
    if (control !== -1) this.fail("a control character is not allowed in XML", at + control);
    return raw;
  }

  private entities(raw: string, at: number): string {
    this.characters(raw, at);
    if (!raw.includes("&")) return raw;
    return raw.replace(/&([^;&\s]*);?/g, (whole, body: string, pos: number) => {
      if (!whole.endsWith(";")) this.fail("'&' must start an entity reference", at + pos);
      if (body.startsWith("#")) {
        const code = body.startsWith("#x")
          ? /^#x[0-9a-fA-F]+$/.test(body)
            ? parseInt(body.slice(2), 16)
            : NaN
          : /^#[0-9]+$/.test(body)
            ? parseInt(body.slice(1), 10)
            : NaN;
        if (!isXmlChar(code)) this.fail(`invalid character reference &${body};`, at + pos);
        return String.fromCodePoint(code);
      }
      const value = PREDEFINED.get(body);
      if (value === undefined) this.fail(`unknown entity &${body};`, at + pos);
      return value;
    });
  }

  private namespaces(
    parent: Map<string, string>,
    attributes: [string, string][],
    at: number,
  ): Map<string, string> {
    let scope = parent;
    for (const [name, value] of attributes) {
      if (name !== "xmlns" && !name.startsWith("xmlns:")) continue;
      if (scope === parent) scope = new Map(parent);
      const prefix = name === "xmlns" ? "" : name.slice(6);
      // Namespaces in XML 1.0, 3: `xml` only to its own URI, which no other name may take; `xmlns` never.
      if (prefix === "xmlns" || value === XMLNS_NS) this.fail(`${name} is reserved`, at);
      if ((prefix === "xml") !== (value === XML_NS)) this.fail(`${name} is reserved`, at);
      if (prefix !== "" && value === "") this.fail(`prefix ${prefix} cannot be undeclared`, at);
      scope.set(prefix, value);
    }
    return scope;
  }

  /** Turns the raw tree into the public one, resolving every prefix against its scope. */
  private resolve(raw: RawElement): XmlElement {
    const [prefix, name] = splitQName(raw.qname);
    const ns = raw.scope.get(prefix) ?? "";
    if (prefix !== "" && !raw.scope.has(prefix)) {
      this.fail(`prefix ${prefix} is not declared`, raw.offset);
    }
    const attributes: XmlAttribute[] = [];
    const seen = new Set<string>();
    for (const [qname, value] of raw.rawAttributes) {
      if (qname === "xmlns" || qname.startsWith("xmlns:")) continue;
      const [p, local] = splitQName(qname);
      if (p !== "" && !raw.scope.has(p)) this.fail(`prefix ${p} is not declared`, raw.offset);
      const attrNs = p === "" ? "" : raw.scope.get(p)!;
      const key = `${attrNs} ${local}`;
      if (seen.has(key)) this.fail(`attribute ${local} appears twice`, raw.offset);
      seen.add(key);
      attributes.push({ ns: attrNs, name: local, value });
    }
    const { line, column } = this.position(raw.offset);
    return {
      ns,
      name,
      prefix,
      attributes,
      children: raw.children.map((c) => this.resolve(c)),
      text: raw.text,
      line,
      column,
    };
  }

  private name(): string {
    const start = this.i;
    while (this.i < this.src.length && !/[\s/>=]/.test(this.src[this.i]!)) this.i++;
    const name = this.src.slice(start, this.i);
    const parts = name.split(":");
    if (parts.length > 2 || !parts.every((p) => NC_NAME.test(p))) {
      this.fail(name ? `invalid name "${name}"` : "expected a name", start);
    }
    return name;
  }

  private comment(): void {
    const end = this.src.indexOf("-->", this.i + 4);
    if (end === -1) this.fail("unterminated comment", this.i);
    this.i = end + 3;
  }

  private pi(): void {
    const end = this.src.indexOf("?>", this.i + 2);
    if (end === -1) this.fail("unterminated processing instruction", this.i);
    if (/^<\?xml\s/i.test(this.src.slice(this.i, this.i + 6))) {
      this.fail("the XML declaration must come first", this.i);
    }
    this.i = end + 2;
  }

  private skipSpace(): boolean {
    const start = this.i;
    while (/[ \t\r\n]/.test(this.src[this.i] ?? "")) this.i++;
    return this.i > start;
  }

  private position(offset: number): { line: number; column: number } {
    if (!this.lineStarts) {
      this.lineStarts = [0];
      for (let k = 0; k < this.src.length; k++) {
        if (this.src.charCodeAt(k) === 10) this.lineStarts.push(k + 1);
      }
    }
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - this.lineStarts[lo]! + 1 };
  }

  private fail(reason: string, offset: number): never {
    const { line, column } = this.position(offset);
    throw new XmlSyntaxError(reason, line, column);
  }
}

function splitQName(qname: string): [string, string] {
  const colon = qname.indexOf(":");
  return colon === -1 ? ["", qname] : [qname.slice(0, colon), qname.slice(colon + 1)];
}

function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

/** The first child in namespace `ns` named `name`. */
export function child(
  el: XmlElement | undefined,
  ns: string,
  name: string,
): XmlElement | undefined {
  return el?.children.find((c) => c.ns === ns && c.name === name);
}

/** Every child in namespace `ns` named `name`, in document order. */
export function children(el: XmlElement | undefined, ns: string, name: string): XmlElement[] {
  return el ? el.children.filter((c) => c.ns === ns && c.name === name) : [];
}

/** An attribute's value; `ns` is "" for the usual unprefixed attribute. */
export function attribute(el: XmlElement | undefined, name: string, ns = ""): string | undefined {
  return el?.attributes.find((a) => a.ns === ns && a.name === name)?.value;
}

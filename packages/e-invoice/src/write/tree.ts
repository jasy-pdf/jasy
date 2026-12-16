// An XML document built from absolute paths, then written in schema order. Both syntaxes are
// sequence-bound; the writers place values by path and never decide an order themselves.

/** One step of a path: the element and which occurrence of it under its parent. */
export interface Step {
  name: string;
  occurrence: string | number;
}

export interface XmlNode {
  name: string;
  occurrence: string | number;
  attributes: Map<string, string>;
  text?: string;
  children: XmlNode[];
  /** `name#occurrence` -> child, so a second value for one element finds it again. */
  byStep: Map<string, XmlNode>;
}

/** Complex type -> its children in order, each `[name, type ("" for a plain value), optional?]`. */
export type Order = Readonly<Record<string, readonly (readonly [string, string, boolean?])[]>>;

export const node = (name: string, occurrence: string | number = 0): XmlNode => ({
  name,
  occurrence,
  attributes: new Map(),
  children: [],
  byStep: new Map(),
});

/** The element at `steps` below `root`, created with every ancestor it lacks. */
export function at(root: XmlNode, steps: Step[]): XmlNode {
  let current = root;
  for (const { name, occurrence } of steps) {
    const key = `${name}#${occurrence}`;
    let child = current.byStep.get(key);
    if (!child) {
      child = node(name, occurrence);
      current.byStep.set(key, child);
      current.children.push(child);
    }
    current = child;
  }
  return current;
}

// A reader turns a raw CR into a line feed and, in an attribute, any whitespace into a space
// (XML 1.0, 2.11 and 3.3.3); written as references they survive.
const escapeText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#13;");
const escapeAttribute = (s: string) =>
  escapeText(s).replace(/"/g, "&quot;").replace(/\t/g, "&#9;").replace(/\n/g, "&#10;");

/**
 * Writes `root` with every element's children in the order its type declares; occurrences of one
 * element keep the order they were created in, two terms told apart their option order. `alwaysWritten` names elements every profile
 * requires even when empty (CII's ApplicableHeaderTradeDelivery); any other missing one is the
 * pre-flight's to name - an empty tax or party says nothing.
 */
export function serialize(
  root: XmlNode,
  rootType: string,
  order: Order,
  namespaces: Record<string, string>,
  alwaysWritten: ReadonlySet<string> = new Set(),
): string {
  const write = (el: XmlNode, type: string | undefined, top = false): string => {
    const declared = type ? order[type] : undefined;
    let children = el.children;
    if (declared) {
      const missing = declared
        .filter(([name]) => alwaysWritten.has(name) && !el.children.some((c) => c.name === name))
        .map(([name]) => node(name));
      const rank = new Map(declared.map(([name], i) => [name, i]));
      // Two terms told apart on one element keep their option order (BT-110 before BT-111).
      const option = (n: XmlNode) => (typeof n.occurrence === "number" ? n.occurrence : 0);
      children = [...el.children, ...missing].sort(
        (a, b) =>
          (rank.get(a.name) ?? Infinity) - (rank.get(b.name) ?? Infinity) || option(a) - option(b),
      );
      const unknown = children.find((c) => !rank.has(c.name));
      if (unknown) throw new Error(`${unknown.name} has no place in ${type}`);
    }
    const typeOf = new Map(declared?.map(([name, childType]) => [name, childType]));
    const xmlns = top
      ? Object.entries(namespaces)
          .map(([prefix, uri]) => (prefix ? ` xmlns:${prefix}="${uri}"` : ` xmlns="${uri}"`))
          .join("")
      : "";
    const attributes = [...el.attributes]
      .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
      .join("");
    const inner =
      el.text !== undefined
        ? escapeText(el.text)
        : children.map((c) => write(c, typeOf.get(c.name))).join("");
    return `<${el.name}${xmlns}${attributes}>${inner}</${el.name}>`;
  };

  return `<?xml version="1.0" encoding="UTF-8"?>\n${write(root, rootType, true)}`;
}

/**
 * The invoice's own fields in the order they are written. Documents told apart by a type code share
 * one element (BT-17, BT-18, BG-24); they follow EN 16931's order, not the order an object lists them.
 */
export function rootEntries(invoice: object): [string, unknown][] {
  const first = ["tenders", "invoicedObjects"];
  const rank = (key: string) => (first.includes(key) ? first.indexOf(key) : first.length);
  return Object.entries(invoice).sort(([a], [b]) => rank(a) - rank(b));
}

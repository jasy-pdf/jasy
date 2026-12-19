import { createRenderer } from "svelte/renderer";
import type { Descriptor, DescriptorChild } from "@jasy/pdf";

/**
 * A node in our tree, shaped like a `Descriptor` already. Elements carry the props their component
 * handed over as ONE `props` attribute; text and comment nodes carry `text`. `parent` is bookkeeping
 * for Svelte's tree operations, stripped on the way out.
 */
export interface JNode {
  type: string;
  props: Record<string, any>;
  children: JNode[];
  text?: string;
  parent: JNode | null;
}

const FRAGMENT = "#fragment";
const TEXT = "#text";
const COMMENT = "#comment";

const node = (type: string, text?: string): JNode => ({
  type,
  props: {},
  children: [],
  parent: null,
  ...(text === undefined ? {} : { text }),
});

function detach(n: JNode): void {
  const siblings = n.parent?.children;
  const i = siblings?.indexOf(n) ?? -1;
  if (siblings && i >= 0) siblings.splice(i, 1);
  n.parent = null;
}

/**
 * The renderer every `*.jasy.svelte` component is compiled against. It builds plain data: the engine
 * itself is never imported here, so the tree costs nothing to build and nothing to throw away.
 */
export default createRenderer<{ fragment: JNode; element: JNode; text: JNode; comment: JNode }>({
  createFragment: () => node(FRAGMENT),
  createElement: (type) => node(type),
  createText: (text) => node(TEXT, text),
  createComment: (text) => node(COMMENT, text),
  getNodeType: (n) =>
    n.type === FRAGMENT
      ? "fragment"
      : n.type === TEXT
        ? "text"
        : n.type === COMMENT
          ? "comment"
          : "element",
  getText: (n) => n.text ?? null,
  setText: (n, text) => {
    n.text = text;
  },
  // Our components pass everything as one `props` attribute, so no prop is read as an event (`onValue`)
  // or a style on the way.
  getAttribute: () => null,
  setAttribute: (n, name, value) => {
    if (name === "props") n.props = (value as Record<string, any>) ?? {};
  },
  removeAttribute: (n, name) => {
    if (name === "props") n.props = {};
  },
  hasAttribute: (_n, name) => name === "props",
  getFirstChild: (n) => n.children[0] ?? null,
  getLastChild: (n) => n.children.at(-1) ?? null,
  getNextSibling: (n) => {
    const siblings = n.parent?.children;
    return siblings?.[siblings.indexOf(n) + 1] ?? null;
  },
  getParent: (n) => n.parent,
  insert: (parent, child, anchor) => {
    const added = child.type === FRAGMENT ? child.children.splice(0) : [child];
    for (const c of added) {
      detach(c);
      c.parent = parent;
    }
    const i = anchor ? parent.children.indexOf(anchor) : -1;
    if (i >= 0) parent.children.splice(i, 0, ...added);
    else parent.children.push(...added);
  },
  remove: detach,
  addEventListener: () => {},
  removeEventListener: () => {},
});

// Text and Paragraph read their children as text, so whitespace there is content (`{" "}` between two
// spans). Everywhere else a whitespace-only string would become an empty Text with a stray `gap`.
const TEXT_PARENTS = new Set(["text", "paragraph", "span"]);
// A field's children are the label it draws: `<Checkbox name="agree">I agree</Checkbox>`.
const LABELLED = new Set(["checkbox", "push-button", "signature-field"]);

function toDescriptor(n: JNode): DescriptorChild | null {
  if (n.type === COMMENT) return null;
  if (n.type === TEXT) return n.text ?? "";
  if (LABELLED.has(n.type)) {
    const label = textOf(n).trim();
    return { type: n.type, props: label ? { ...n.props, label } : n.props, children: [] };
  }
  return { type: n.type, props: n.props, children: childDescriptors(n) };
}

const textOf = (n: JNode): string =>
  n.type === TEXT ? (n.text ?? "") : n.children.map(textOf).join("");

/**
 * A node's children as descriptors - also what a `Flow` or `PageBuilder` reads its rendered content
 * from. `Total: {sum}` is two text nodes in Svelte; merged back into one string they measure and kern
 * as the one run they are.
 */
export function childDescriptors(n: JNode): DescriptorChild[] {
  const out: DescriptorChild[] = [];
  for (const c of n.children) {
    const d = toDescriptor(c);
    if (d === null) continue;
    const last = out[out.length - 1];
    if (typeof d === "string" && typeof last === "string") out[out.length - 1] = last + d;
    else out.push(d);
  }
  return TEXT_PARENTS.has(n.type)
    ? out.filter((d) => d !== "")
    : out.filter((d) => typeof d !== "string" || d.trim() !== "");
}

/** The `<Document>` among the roots a component rendered into `target`, as the engine's descriptor. */
export function documentIn(target: JNode): Descriptor | undefined {
  const doc = target.children.find((c) => c.type === "document");
  return doc && (toDescriptor(doc) as Descriptor);
}

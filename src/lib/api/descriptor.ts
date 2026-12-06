import { PDFElement } from "../elements/pdf-element.ts";
import { PDFDocumentElement } from "../elements/pdf-document-element.ts";
import { PageElement } from "../elements/page-element.ts";
import { TextSegment } from "../elements/text-element.ts";
import { Text, Paragraph, span } from "./text.ts";
import {
  Column,
  Row,
  Box,
  Padding,
  Spacer,
  PageBreak,
  keepTogether,
  Expanded,
  Positioned,
  Align,
  Center,
  SizedBox,
  LayoutBuilder,
  type LayoutSpace,
  Link,
  Anchor,
  Bookmark,
  Rotated,
  RotatedBox,
} from "./layout.ts";
import { Canvas, Divider, Image, Svg, VerticalDivider } from "./content.ts";
import { Page, Document, DefaultTextStyle, measure, type MeasureOptions } from "./structure.ts";
import {
  PageBuilder,
  PageCount,
  PageNumber,
  SubPageCount,
  SubPageNumber,
  type PageInfo,
} from "./page-builder.ts";
import { Table, Cell } from "./table.ts";
import {
  ColumnBreak,
  ColumnSpan,
  Flow,
  FlowWithoutRegionError,
  Region,
  SplitView,
  type FlowPage,
} from "./flow.ts";
import {
  Checkbox,
  Dropdown,
  ListBox,
  PushButton,
  RadioGroup,
  SignatureField,
  TextField,
} from "./forms.ts";

/**
 * The framework-agnostic contract (the firewall). A binding (Vue/React, or any tree-builder)
 * produces a tree of these plain descriptors; `build` turns each node into an engine element
 * through the SAME factories the programmatic API uses - one mapping, shared by every binding.
 */
export interface Descriptor {
  type: string;
  props?: Record<string, any>;
  children?: DescriptorChild[];
}
export type DescriptorChild = Descriptor | string;

/** A registry entry: turn a node's props + raw children into an engine element. */
export type ElementFactory = (props: any, children: DescriptorChild[]) => PDFElement;

// Element children (Column/Row/Box/Page/…) → built recursively. Text/Paragraph children are
// strings or `span` descriptors and become content instead.
function elementChildren(children: DescriptorChild[]): PDFElement[] {
  return children.map(build);
}

function textOf(node: DescriptorChild): string {
  if (typeof node === "string") return node;
  const first = node.children?.[0];
  return typeof first === "string" ? first : "";
}

function toSegment(c: DescriptorChild): TextSegment {
  if (typeof c === "string") return span(c);
  if (c.type === "span") return span(textOf(c), c.props);
  throw new Error(`A Text child must be a string or a span, got "${c.type}"`);
}

function textContent(children: DescriptorChild[]): string | TextSegment[] {
  if (children.length === 1 && typeof children[0] === "string") return children[0];
  return children.map(toSegment);
}

// A `<TableCell>`'s content → a `Cell`: a lone string stays a string (the table wraps it in Text);
// otherwise its children are built (a single element, or a Column of several).
function buildCell(cell: DescriptorChild): Cell {
  if (typeof cell === "string") return cell;
  const kids = cell.children ?? [];
  if (kids.length === 1 && typeof kids[0] === "string") return kids[0];
  if (kids.length === 0) return "";
  const els = kids.map(build);
  return els.length === 1 ? els[0] : Column(els);
}

// A `<TableRow>`'s `<TableCell>` children → one row of `Cell`s.
function rowCells(row: Descriptor): Cell[] {
  return (row.children ?? [])
    .filter((c): c is Descriptor => typeof c !== "string" && c.type === "table-cell")
    .map(buildCell);
}

// A `#header` / `#footer` slot's content → one element (a Column if it holds several; strings → Text).
function slotElement(node: Descriptor): PDFElement {
  const els = (node.children ?? []).map((c) => (typeof c === "string" ? Text(c) : build(c)));
  return els.length === 1 ? els[0] : Column(els);
}

// The single child a wrapper takes (`Link`, `Anchor`, `Bookmark`, `Rotated`, ...). Several children are
// stacked in a Column, so `<JasyLink><Text/><Text/></JasyLink>` behaves like the factory would.
function wrappedChild(children: DescriptorChild[]): PDFElement {
  const els = children.map((c) => (typeof c === "string" ? Text(c) : build(c)));
  if (els.length === 0) throw new Error("A wrapper element needs exactly one child");
  return els.length === 1 ? els[0] : Column(els);
}

/** A page's content without its `#header` / `#footer` markers, in order. */
function pageBody(children: DescriptorChild[]): DescriptorChild[] {
  return children.filter(
    (c) => typeof c === "string" || (c.type !== "page-header" && c.type !== "page-footer"),
  );
}

const REGISTRY: Record<string, ElementFactory> = {
  document: (props, children) => {
    const doc = Document(props, elementChildren(children) as PageElement[]);
    // A binding can register fonts declaratively: `fonts: { Name: bytes | path | family }`.
    if (props.fonts) {
      for (const [name, src] of Object.entries(props.fonts)) doc.addFont(name, src as any);
    }
    return doc;
  },
  page: (props, children) => {
    // `#header` / `#footer` arrive as `page-header` / `page-footer` marker children (read raw); the rest
    // is the body. Both repeat on every physical page the body paginates onto.
    const slot = (type: string) => {
      const m = children.find((c): c is Descriptor => typeof c !== "string" && c.type === type);
      return m ? slotElement(m) : undefined;
    };
    const body = pageBody(children);
    return Page(
      { ...props, header: slot("page-header"), footer: slot("page-footer") },
      elementChildren(body),
    );
  },
  column: (props, children) => Column(props, elementChildren(children)),
  row: (props, children) => Row(props, elementChildren(children)),
  box: (props, children) => Box(props, elementChildren(children)),
  padding: (props, children) => Padding(props.insets ?? 0, elementChildren(children)[0]),
  expanded: (props, children) => Expanded(props, elementChildren(children)[0]),
  spacer: (props) => Spacer(props?.flex),
  "page-break": () => PageBreak(),
  "keep-together": (_props, children) => keepTogether(elementChildren(children)),
  divider: (props) => Divider(props),
  "vertical-divider": (props) => VerticalDivider(props),
  align: (props, children) => Align(props, wrappedChild(children)),
  center: (_props, children) => Center(wrappedChild(children)),
  "sized-box": (props, children) =>
    SizedBox(props, children.length > 0 ? wrappedChild(children) : undefined),
  image: (props) => Image(props.src, props),
  // `src` is markup, a path or bytes - the same three the factory takes.
  svg: (props) => Svg(props.src, props),
  // `paint` is a function PROP - `<Canvas :paint="drawChart" />` in a template passes one like any
  // other value. (Unlike `PageBuilder`, whose closure is the CHILD and has no template form.)
  canvas: (props) => Canvas(props, props.paint),
  text: (props, children) => Text(textContent(children), props),
  paragraph: (props, children) => Paragraph(textContent(children), props),
  // `<Table>` reads its `<TableRow>`/`<TableCell>` structure raw; one row may be marked `header`.
  table: (props, children) => {
    const rows = children.filter(
      (c): c is Descriptor => typeof c !== "string" && c.type === "table-row",
    );
    const header = rows.find((r) => r.props?.header);
    const body = rows.filter((r) => !r.props?.header);
    return Table({ ...props, header: header ? rowCells(header) : undefined }, body.map(rowCells));
  },
  // A Flow's `page` is a function prop: the binding renders one page of the template per call.
  flow: (props, children) =>
    Flow(
      {
        gap: props.gap,
        balance: props.balance,
        template: (info: FlowPage) => {
          const page: DescriptorChild[] = props.page?.(info) ?? [];
          if (page.length === 0) throw new FlowWithoutRegionError();
          return wrappedChild(page);
        },
      },
      elementChildren(children),
    ),
  region: (props) => Region(props),
  "column-break": () => ColumnBreak(),
  "column-span": (_props, children) => ColumnSpan(wrappedChild(children)),
  "split-view": (props, children) => SplitView(props, elementChildren(children)),
  positioned: (props, children) => Positioned(props, elementChildren(children)[0]),
  "default-text-style": (props, children) => DefaultTextStyle(props, elementChildren(children)),

  // Navigation. `Link` takes exactly one of `href` (a URL) or `to` (an `Anchor` name) - the factory
  // enforces that, so a template typo surfaces as an error instead of a dead link.
  link: (props, children) => Link(props, wrappedChild(children)),
  anchor: (props, children) => Anchor(props, wrappedChild(children)),
  bookmark: (props, children) => Bookmark(props, wrappedChild(children)),

  // Transforms.
  rotated: (props, children) => Rotated(props, wrappedChild(children)),
  "rotated-box": (props, children) => RotatedBox(props, wrappedChild(children)),

  // Page numbers. A binding renders `build` per page, like a Flow's `page`; nothing built is an empty
  // Column, so a builder can show something on some pages only.
  "page-builder": (props) => {
    // A descriptor posted as JSON loses its functions; say so here, not mid-layout.
    if (typeof props.build !== "function") {
      throw new Error(
        "A page-builder needs a `build` function prop (lost if the descriptor went through JSON).",
      );
    }
    return PageBuilder((info: PageInfo) => {
      const built: DescriptorChild[] = props.build(info) ?? [];
      return built.length === 0 ? Column([]) : wrappedChild(built);
    });
  },
  // The binding renders `build` in place for the width the engine asks with, as for a page-builder.
  "layout-builder": (props) => {
    if (typeof props.build !== "function") {
      throw new Error(
        "A layout-builder needs a `build` function prop (lost if the descriptor went through JSON).",
      );
    }
    return LayoutBuilder((space: LayoutSpace) => {
      const built: DescriptorChild[] = props.build(space) ?? [];
      return built.length === 0 ? Column([]) : wrappedChild(built);
    });
  },
  "page-number": (props) => PageNumber(props),
  "page-count": (props) => PageCount(props),
  "sub-page-number": (props) => SubPageNumber(props),
  "sub-page-count": (props) => SubPageCount(props),

  // Form fields. The three list-like ones take their choices as a SECOND argument in TypeScript; a
  // template has no second argument, so here they arrive as an `options` prop. `choiceList` accepts both
  // the short spelling and the explicit one, because an export value and its label are usually the same
  // string and having to write it twice is noise.
  "text-field": (props) => TextField(props),
  checkbox: (props) => Checkbox(props),
  "radio-group": (props) => RadioGroup(props, radioChoices(props.options)),
  dropdown: (props) => Dropdown(props, choiceList(props.options)),
  "list-box": (props) => ListBox(props, choiceList(props.options)),
  "push-button": (props) => PushButton(props),
  "signature-field": (props) => SignatureField(props),
};

/** `["S", "M"]` or `[{ value: "DE", label: "Germany" }]` - both mean the same thing to a choice field. */
function choiceList(raw: unknown): Array<string | { value: string; label?: string }> {
  if (!Array.isArray(raw)) {
    throw new Error("jasy: a choice field needs an `options` array (strings or {value, label}).");
  }
  return raw as Array<string | { value: string; label?: string }>;
}

/** A radio button always shows a label, so the short spelling means "label is the value". */
function radioChoices(raw: unknown): Array<{ value: string; label: string }> {
  return choiceList(raw).map((o) =>
    typeof o === "string" ? { value: o, label: o } : { value: o.value, label: o.label ?? o.value },
  );
}

/**
 * Registers a custom element type, so a binding (or a user-defined component) can introduce
 * its own tag that resolves to an engine element through this same seam. Overwrites an
 * existing type of the same name.
 */
export function registerElement(type: string, factory: ElementFactory): void {
  REGISTRY[type] = factory;
}

/** Turns one descriptor node (or bare string → `Text`) into an engine element. */
export function build(node: DescriptorChild): PDFElement {
  if (typeof node === "string") return Text(node);
  const factory = REGISTRY[node.type];
  if (!factory) throw new Error(`Unknown element type: "${node.type}"`);
  return factory(node.props ?? {}, node.children ?? []);
}

/** Builds a descriptor tree whose root is a `document` into the renderable root element. */
export function buildDocument(root: Descriptor): PDFDocumentElement {
  if (root.type !== "document") throw new Error(`Expected a "document" root, got "${root.type}"`);
  return build(root) as PDFDocumentElement;
}

/**
 * A binding's `measure`: the size of what the first page of a document descriptor holds, measured as
 * part of that document - its fonts and text defaults. One child is measured on its own; several as
 * the page stacks them, in its column with its `gap`, `justify` and `align`.
 */
export function measurePageBody(
  root: Descriptor,
  options: Omit<MeasureOptions, "document"> = {},
): Promise<{ width: number; height: number }> {
  const page = root.children?.find(
    (c): c is Descriptor => typeof c !== "string" && c.type === "page",
  );
  const body = pageBody(page?.children ?? []);
  if (body.length === 0) throw new Error("measure needs something to measure");
  const { gap, justify, align } = page!.props ?? {};
  const element =
    body.length === 1 ? build(body[0]!) : Column({ gap, justify, align }, elementChildren(body));
  return measure(element, { ...options, document: buildDocument(root) });
}

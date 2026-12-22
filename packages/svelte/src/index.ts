// @jasy/svelte - author PDFs as Svelte components. Components named `*.jasy.svelte` are compiled
// against the PDF renderer by the `jasy()` Vite plugin (`@jasy/svelte/vite`); this entry renders them,
// in the browser and on a server.
import { flushSync, mount, unmount, type Component, type ComponentProps } from "svelte";
import {
  buildDocument,
  measurePageBody,
  renderPdf,
  renderToBytes,
  type Descriptor,
  type DocumentOptions,
  type FontSource,
  type MeasureOptions,
  type PDFDocumentElement,
  type RenderOptions,
} from "@jasy/pdf";
import renderer, { documentIn } from "./renderer.js";
import Measure from "./components/Measure.jasy.svelte";

export * from "./components.js";
export type * from "./types.js";

/** What a render takes: the component's props, and the engine's render options. */
export type SvelteRenderOptions<C extends Component<any>> = RenderOptions & {
  props?: ComponentProps<C>;
};

/**
 * Mounts a component whose root is a `<Document>` and returns its descriptor, still mounted: a `Flow`
 * or a `PageBuilder` renders its content while the engine lays the document out.
 */
function mountDocument(
  component: Component<any>,
  props: Record<string, any> = {},
): { descriptor: Descriptor; unmount: () => void } {
  const target = renderer.createFragment();
  const app = mount(component, { target, props, renderer });
  flushSync();
  const descriptor = documentIn(target);
  if (!descriptor) {
    unmount(app);
    throw new Error("@jasy/svelte: the component must render a <Document>.");
  }
  return { descriptor, unmount: () => void unmount(app) };
}

async function rendered<T>(
  component: Component<any>,
  props: Record<string, any> | undefined,
  render: (doc: PDFDocumentElement) => Promise<T>,
): Promise<T> {
  const { descriptor, unmount } = mountDocument(component, props);
  try {
    return await render(buildDocument(descriptor));
  } finally {
    unmount();
  }
}

/** Render a component whose root is a `<Document>` to PDF bytes - in the browser or on a server. */
export function renderToPdf<C extends Component<any>>(
  component: C,
  { props, ...options }: SvelteRenderOptions<C> = {},
): Promise<Uint8Array<ArrayBuffer>> {
  return rendered(component, props, (doc) => renderToBytes(doc, options));
}

/** Render a component to the raw PDF string - in the browser or on a server. */
export function renderToPdfString<C extends Component<any>>(
  component: C,
  { props, ...options }: SvelteRenderOptions<C> = {},
): Promise<string> {
  return rendered(component, props, (doc) => renderPdf(doc, options));
}

/**
 * The engine descriptor for a component's `<Document>`, a plain object. As JSON it loses what JSON
 * cannot hold: bytes and functions - a `Canvas`'s paint, and a `Flow` or `PageBuilder`, which render
 * during the PDF render. Those documents go through `renderToPdf`.
 */
export function toDocumentDescriptor<C extends Component<any>>(
  component: C,
  props?: ComponentProps<C>,
): Descriptor {
  const { descriptor, unmount } = mountDocument(component, props);
  unmount();
  return descriptor;
}

/** What `measure` offers the component; `document` is the `<Document>` props it is measured in. */
export type SvelteMeasureOptions<C extends Component<any>> = Omit<MeasureOptions, "document"> & {
  props?: ComponentProps<C>;
  document?: DocumentOptions & { fonts?: Record<string, FontSource> };
};

/**
 * The size a component takes in the space offered, without rendering anything:
 * `await measure(Card, { props: { item }, width: 300 })`. Measured inside a `<Document>` with
 * `options.document` as its props - its fonts and text defaults - so the size is the size drawn.
 */
export async function measure<C extends Component<any>>(
  component: C,
  { props, document, ...offered }: SvelteMeasureOptions<C> = {},
): Promise<{ width: number; height: number }> {
  const { descriptor, unmount } = mountDocument(Measure, {
    component,
    props: props ?? {},
    document: document ?? {},
  });
  try {
    return await measurePageBody(descriptor, offered);
  } finally {
    unmount();
  }
}

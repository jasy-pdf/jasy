import { readFileBytes } from "../platform/node-fs.ts";
import { PDFDocumentElement } from "../elements/pdf-document-element.ts";
import { PageElement, PDFPageConfig } from "../elements/page-element.ts";
import { PDFElement } from "../elements/pdf-element.ts";
import { DefaultTextStyleElement } from "../elements/layout/default-text-style-element.ts";
import type { OverflowPolicy } from "../layout/fragmentation.ts";
import type { DiagnosticHandler } from "../common/diagnostics.ts";
import { PageSize, pageFormats } from "../constants/page-sizes.ts";
import { resolveEdges } from "../layout/insets.ts";
import { Orientation, PDFConfig } from "../common/pdf-config.ts";
import { PDFDocument } from "../renderer/pdf-document-class.ts";
import { layoutContext } from "../renderer/pdf-renderer.ts";
import { prepareLayout } from "../load/prepare.ts";
import { BoxConstraints } from "../layout/box-constraints.ts";
import { FontStyle } from "../common/font-style.ts";
import { getArrayBuffer } from "../utils/utf8-to-windows1252-encoder.ts";
import { createSecurityHandler, type EncryptOptions } from "../crypto/security-handler.ts";
// Public types so users can name the encryption options.
export type { EncryptOptions, Permissions } from "../crypto/security-handler.ts";
import { uaXmp } from "../utils/ua-xmp.ts";
import { Column, StackOptions } from "./layout.ts";
import { loadFontFromUrl, type UrlFontSource } from "./font-url.ts";
import { Insets, toEdges } from "./insets.ts";
import { TextDefaults, toTextStyleOverride } from "./text.ts";
import type { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { isWoff2, woff2ToSfnt } from "../utils/woff2.ts";

const MM_TO_PT = 72 / 25.4; // 1 mm in PDF points

/** A custom page size. Use the `mm()` helper for millimetres, or pass points directly. */
export interface CustomSize {
  width: number;
  height: number;
  unit?: "pt" | "mm";
}

/** Millimetres → a custom page size, e.g. a 50×65 mm label: `Page({ size: mm(50, 65) }, …)`. */
export function mm(width: number, height: number): CustomSize {
  return { width, height, unit: "mm" };
}

/** A page size: a named `PageSize`/string (`"A4"`, `"letter"`, any case), or a `CustomSize`. */
export type PageSizeInput = PageSize | string | CustomSize;

const PAGE_SIZE_VALUES = new Set<string>(Object.values(PageSize));

function toPageSize(input: PageSize | string): PageSize {
  const v = String(input).toLowerCase();
  if (!PAGE_SIZE_VALUES.has(v)) throw new Error(`Unknown page size: "${input}"`);
  return v as PageSize;
}

/** Resolve `size` into config fields: a named `pageSize`, or an explicit [width, height] in points. */
function resolveSize(
  input: PageSizeInput | undefined,
): Pick<PDFPageConfig, "pageSize" | "customSize"> {
  if (input !== undefined && typeof input === "object") {
    if (Array.isArray(input)) {
      throw new Error(
        `Invalid page size [${input.join(", ")}]: a custom size is { width, height } in points, or mm(width, height).`,
      );
    }
    const f = input.unit === "mm" ? MM_TO_PT : 1;
    const [width, height] = [input.width * f, input.height * f];
    if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
      throw new Error(
        `Invalid page size { width: ${input.width}, height: ${input.height} }: both must be positive numbers.`,
      );
    }
    return { pageSize: PageSize.A4, customSize: [width, height] };
  }
  return { pageSize: input !== undefined ? toPageSize(input) : PageSize.A4 };
}

/** Default page margin (all sides, points) when a `Page` doesn't set one. */
const DEFAULT_MARGIN = 56;

// A Page passes only these three to the Column its children sit in; the other stack options would do nothing.
export interface PageOptions extends Pick<StackOptions, "gap" | "justify" | "align"> {
  /** Page size (default A4). */
  size?: PageSizeInput;
  orientation?: "portrait" | "landscape";
  /** Page margin (default 56pt all sides). */
  margin?: Insets;
  /** Laid out at the top, repeated on every physical page. */
  header?: PDFElement;
  /** Laid out at the bottom, repeated on every physical page. */
  footer?: PDFElement;
}

/**
 * One page template. `Page(children)` or `Page(opts, children)`. The children are stacked
 * (auto-wrapped in a `Column`, locked §6) inside the content box; `header`/`footer` repeat
 * on every physical page the content paginates onto.
 */
export function Page(children: PDFElement[]): PageElement;
export function Page(opts: PageOptions, children: PDFElement[]): PageElement;
export function Page(a: PageOptions | PDFElement[], b?: PDFElement[]): PageElement {
  const isOpts = !Array.isArray(a);
  const opts = (isOpts ? a : {}) as PageOptions;
  const children = (isOpts ? (b ?? []) : a) as PDFElement[];

  const size = resolveSize(opts.size);
  const landscape = opts.orientation === "landscape";
  // A percentage margin resolves against the page WIDTH (see `Insets`), which is known right here -
  // the page is the one box whose geometry does not depend on a parent.
  const [w, h] = size.customSize ?? pageFormats[size.pageSize ?? PageSize.A4];
  const pageWidth = landscape ? h : w;
  const [top, right, bottom, left] = resolveEdges(
    toEdges(opts.margin ?? DEFAULT_MARGIN),
    pageWidth,
  );
  const config: PDFPageConfig = {
    ...size,
    orientation: landscape ? Orientation.landscape : Orientation.portrait,
    margin: { top, right, bottom, left },
  };

  return new PageElement({
    config,
    header: opts.header,
    footer: opts.footer,
    children: [Column({ gap: opts.gap, justify: opts.justify, align: opts.align }, children)],
  });
}

/** Where color emoji come from when a code point isn't in the current text font, so `Text("Hi 😅")`
 *  works in one string. Either a **font** (native vector, offline - recommended; register it in
 *  `fonts`) as a string name or `{ font }`, or an **image/CDN source** `{ url, format }` (react-pdf
 *  style: fetches `${url}${hexCodePoint}.${format}`, e.g. a Twemoji CDN). The font source is better
 *  (vector, no network); the image source exists for parity + as an escape hatch. */
export type EmojiSource = string | { font: string } | { url: string; format?: "png" };

/** Document options: PDF metadata plus the inheritable text defaults (font, size, color, lineHeight,
 *  align, bold/italic) every `Text` inherits unless it sets its own - Flutter's `DefaultTextStyle`. */
export interface DocumentOptions extends TextDefaults {
  /** PDF metadata. */
  meta?: { title?: string; author?: string };
  /** Color-emoji fallback: emoji code points not in the text font render from this source. */
  emoji?: EmojiSource;
}

/** A single font file for `addFont`: a `.ttf` path (read on Node) or its raw bytes (e.g. a browser
 *  upload). */
export type FontFileSource = string | Uint8Array;

/** A styled font family for `addFont`: one file per style, only `normal` required. `Text({ bold,
 *  italic })` then picks the right face, falling back to `normal`. */
export interface FontFamilyInput {
  normal: FontFileSource;
  bold?: FontFileSource;
  italic?: FontFileSource;
  boldItalic?: FontFileSource;
}

/** What `addFont` accepts: one file (path or bytes), or a styled family. */
export type FontSource = FontFileSource | FontFamilyInput;

/** The object the `Document(...)` factory returns: the element tree plus a managed font registry. */
export interface JasyDocument extends PDFDocumentElement {
  /** Register a font under `name`, then use it via `Text({ font: name })`. The source is a `.ttf`
   *  path (read now, on Node), raw bytes, or a styled family. Re-adding a name overwrites it.
   *  A registered font that no `Text` actually uses is dropped at render and costs nothing. */
  addFont(name: string, source: FontSource): this;
  /** The same, from a URL. Async because the fetch happens NOW, exactly as `addFont` reads a path
   *  now - so a broken link fails where you asked for the font, not inside a later render.
   *  `await doc.addFontFromUrl("Inter", "https://…/Inter-Regular.ttf")`, or a styled family of URLs. */
  addFontFromUrl(name: string, source: UrlFontSource): Promise<this>;
  /** The names of the registered fonts. */
  getFonts(): string[];
  /** Whether a font is registered under `name`. */
  hasFont(name: string): boolean;
}

// Document metadata is a document-render concern, not part of the element tree, so it is
// kept beside the returned element and picked up by `renderPdf`.
const docMeta = new WeakMap<PDFDocumentElement, DocumentOptions["meta"]>();

// Fonts registered via doc.addFont(...), kept beside the element (like meta) and registered on the
// object manager at render time. Path sources are read to bytes in addFont, so the map holds bytes.
const docFonts = new WeakMap<PDFDocumentElement, Map<string, FontBytes | FontFamily>>();

// The document's color-emoji fallback source, kept beside the element and applied at render time.
const docEmoji = new WeakMap<PDFDocumentElement, EmojiSource>();

/**
 * Unwraps a WOFF2 into plain sfnt bytes. WOFF1 is left alone - `registerCustomFont` handles it
 * synchronously, having no dependency to load - so only the async case needs to happen up here.
 */
async function unwrapFontContainers(
  fonts: Record<string, FontBytes | FontFamily>,
): Promise<Record<string, FontBytes | FontFamily>> {
  const convert = async (bytes: FontBytes): Promise<FontBytes> =>
    isWoff2(bytes) ? await woff2ToSfnt(bytes) : bytes;

  const out: Record<string, FontBytes | FontFamily> = {};
  for (const [name, value] of Object.entries(fonts)) {
    if (isFontBytes(value)) {
      out[name] = await convert(value);
      continue;
    }
    const family: FontFamily = { normal: await convert(value.normal) };
    if (value.bold) family.bold = await convert(value.bold);
    if (value.italic) family.italic = await convert(value.italic);
    if (value.boldItalic) family.boldItalic = await convert(value.boldItalic);
    out[name] = family;
  }
  return out;
}

/** Reads any path sources to bytes, leaving bytes / families as-is. */
function resolveFontSource(source: FontSource): FontBytes | FontFamily {
  const read = (s: FontFileSource): FontBytes => (typeof s === "string" ? readFileBytes(s) : s);
  if (typeof source === "string" || source instanceof Uint8Array) {
    return read(source);
  }
  const family: FontFamily = { normal: read(source.normal) };
  if (source.bold) family.bold = read(source.bold);
  if (source.italic) family.italic = read(source.italic);
  if (source.boldItalic) family.boldItalic = read(source.boldItalic);
  return family;
}

/** The document root. `Document(pages)` or `Document(opts, pages)`. */
export function Document(pages: PageElement[]): JasyDocument;
export function Document(opts: DocumentOptions, pages: PageElement[]): JasyDocument;
export function Document(a: DocumentOptions | PageElement[], b?: PageElement[]): JasyDocument {
  const isOpts = !Array.isArray(a);
  const opts = (isOpts ? a : {}) as DocumentOptions;
  const pages = (isOpts ? (b ?? []) : a) as PageElement[];

  const doc = new PDFDocumentElement({
    children: pages,
    defaultTextStyle: toTextStyleOverride(opts),
  }) as JasyDocument;
  if (opts.meta) docMeta.set(doc, opts.meta);
  if (opts.emoji) docEmoji.set(doc, opts.emoji);

  // Managed font registry: addFont registers, getFonts/hasFont query, render reads it (below).
  const registry = new Map<string, FontBytes | FontFamily>();
  docFonts.set(doc, registry);
  doc.addFont = (name, source) => {
    registry.set(name, resolveFontSource(source));
    return doc;
  };
  doc.addFontFromUrl = async (name, source) => {
    registry.set(name, await loadFontFromUrl(source));
    return doc;
  };
  doc.getFonts = () => [...registry.keys()];
  doc.hasFont = (name) => registry.has(name);

  return doc;
}

/**
 * Sets default text properties (font/size/color/lineHeight/align/weight) for a whole subtree -
 * Flutter's `DefaultTextStyle`, the per-section counterpart to the `Document` defaults. Children
 * inherit them unless they set their own, and they layer onto whatever is inherited from above.
 * `DefaultTextStyle(opts, children)`.
 */
export function DefaultTextStyle(
  opts: TextDefaults,
  children: PDFElement[],
): DefaultTextStyleElement {
  return new DefaultTextStyleElement({ style: toTextStyleOverride(opts), child: Column(children) });
}

export type FontBytes = Uint8Array;

/** A font family: one `.ttf` per style. Only `normal` is required; `bold`/`italic`/`boldItalic`
 *  are picked up automatically by `Text({ bold, italic })`, falling back to `normal` if absent. */
export interface FontFamily {
  normal: FontBytes;
  bold?: FontBytes;
  italic?: FontBytes;
  boldItalic?: FontBytes;
}

/** A file to embed in the PDF as an associated file (PDF/A-3 / PDF 2.0). */
export interface Attachment {
  /** Display file name, e.g. `"factur-x.xml"`. */
  name: string;
  data: FontBytes;
  /** `/AFRelationship`, e.g. `"Data"` (ZUGFeRD), `"Source"`, `"Alternative"`. Default `"Unspecified"`. */
  relationship?: string;
  /** MIME type, e.g. `"text/xml"`. Default `"application/octet-stream"`. */
  mimeType?: string;
  description?: string;
}

export interface RenderOptions {
  /** Embedded TrueType fonts, keyed by the name used in `Text({ font })`. The value is either the
   *  raw `.ttf` bytes (registered as `normal`) or a `FontFamily` with per-style files. */
  fonts?: Record<string, FontBytes | FontFamily>;
  /** Files to embed as associated files (e.g. the ZUGFeRD `factur-x.xml`). */
  attachments?: Attachment[];
  /** Document XMP metadata packet (catalog `/Metadata`), e.g. PDF/A-3 + Factur-X. Keep it ASCII. */
  xmp?: string;
  /** ICC profile bytes for a PDF/A `/OutputIntent` (an RGB profile, e.g. sRGB). */
  outputIntent?: FontBytes;
  /** PDF header version, e.g. `"1.7"` for PDF/A-3 (default `"1.4"`). */
  pdfVersion?: string;
  /** Write a trailer `/ID` (required by PDF/A); the id is a deterministic content hash. */
  documentId?: boolean;
  /** Register the standard-14 fonts (default true). Set false for PDF/A so only embedded fonts
   *  appear - then every font name used must be supplied via `fonts`. */
  standardFonts?: boolean;
  /** FlateDecode-compress the streams (default true). Set false for a greppable, uncompressed PDF. */
  compress?: boolean;
  /** Kern the text - ON by default (still labelled experimental while we validate against react-pdf).
   *  Emits `TJ` adjustments from the font's own pairs: standard-14 (AFM), embedded `kern` table, and
   *  embedded `GPOS` Type 2, so every font path kerns. Set `false` to opt out (byte-identical to the
   *  pre-kerning output). Verified against headless Chrome and measured == drawn to the thousandth. */
  kerning?: boolean;
  /** Bake a form field's VALUE into its own appearance stream (`/AP`) - ON by default. Baked values
   *  render identically in every viewer and in print, and are what flattening (later) draws from. Set
   *  `false` to leave text and choice values to the viewer instead (`/NeedAppearances`, what
   *  react-pdf/pdfkit always do). Checkboxes, radios, buttons and signature boxes always carry their
   *  own appearance either way - there is no value to defer. Only meaningful with form fields present. */
  fieldAppearances?: boolean;
  /** Name a field's embedded font in its `/DA` (and embed that font whole), so a viewer draws what is
   *  typed into the field in it too - not only where it must. Without this a field names Helvetica,
   *  unless its text holds what Helvetica cannot draw; then the embedded font is named anyway. A whole
   *  font makes the file larger by its size. */
  fieldFont?: boolean;
  /** What to do when content is taller than a page and cannot break: `"error"` throws (default),
   *  `"warn"` logs and clips, `"ignore"` clips silently. It is always clipped either way. */
  onOverflow?: OverflowPolicy;

  /**
   * Called once, after the render, with the characters no font could draw - they were removed rather
   * than emitted as `.notdef`, which PDF/A forbids. Deliberately a callback and not a policy: a
   * missing tick mark must never stop an invoice from being produced, but the application should be
   * able to SAY which character went missing, where a server log would never be read.
   */
  onMissingGlyphs?: (characters: string[]) => void;
  /**
   * Everything the engine has to say about this document, one call per finding: a page break that had
   * no effect, a group that could not be kept together, clipped overflow, removed characters, ... -
   * each with a stable `code`, the kind of element and its first text. Without it, what warned before
   * still goes to `console.warn`. `onOverflow: "error"` still throws.
   */
  onDiagnostic?: DiagnosticHandler;
  /** Encrypt the PDF with a password (AES-256, the newest standard). NOT compatible with PDF/A
   *  (ZUGFeRD invoices) - encrypting one throws, since PDF/A forbids encryption. */
  encrypt?: EncryptOptions;
  /** Emit an accessible, tagged PDF (structure tree for screen readers). */
  accessible?: boolean;
  /** Document language for accessibility, e.g. `"en-US"` / `"de-DE"` (default `"en-US"`). */
  lang?: string;
  /** Document title (used by accessible readers; also good metadata). */
  title?: string;
}

function isFontBytes(v: FontBytes | FontFamily): v is FontBytes {
  return v instanceof Uint8Array;
}

/**
 * The engine document `renderPdf` renders, set up from the document and the options: config, fonts,
 * kerning, emoji, encryption, attachments. `measure` sets up from it too, so a size measured is the size
 * drawn. Async only for what must be: unwrapping WOFF2 and deriving an encryption key.
 */
async function documentFor(doc: PDFDocumentElement, options?: RenderOptions) {
  const meta = docMeta.get(doc);
  const config: PDFConfig = {
    ...(meta ? { metaData: { title: meta.title, author: meta.author, keywords: [] } } : {}),
    ...(options?.standardFonts === false ? { registerStandardFonts: false } : {}),
  };
  // Fonts registered via doc.addFont(...) plus any passed in options (options win on a name clash).
  const registered = docFonts.get(doc);
  // Containers are unwrapped HERE, before the (synchronous) document constructor registers anything.
  // WOFF2 needs Brotli, which is imported lazily and is therefore async - and this is the last async
  // point every font passes through, whether it came from `addFont`, a URL, or these options.
  const fonts = await unwrapFontContainers({
    ...Object.fromEntries(registered ?? []),
    ...options?.fonts,
  });
  const attachments = options?.attachments ?? [];
  // The security handler's key derivation is async (WebCrypto), so build it here, before the sync
  // PDFDocument constructor wires it into the object manager.
  const securityHandler = options?.encrypt
    ? await createSecurityHandler(options.encrypt)
    : undefined;

  // A throwaway PDFDocument whose build() yields this tree, reusing the engine's standard
  // font registration + config handling (the constructor does both). Custom fonts are
  // registered here, before layout/render, so both the metrics and the backend see them.
  // Captured so the caller can be told what had to be dropped: `render()` is static and builds its own
  // instance, so this is the only place the object manager surfaces.
  let manager: PDFObjectManager | undefined;
  const Engine = class extends PDFDocument {
    constructor() {
      super(config);
      const om = this.objectManager;
      manager = om;
      om.setCompress(options?.compress !== false); // FlateDecode streams by default
      om.setOverflowPolicy(options?.onOverflow ?? "error");
      om.diagnostics.setHandler(options?.onDiagnostic);
      om.setKerning(options?.kerning !== false); // on by default (experimental); `kerning:false` opts out
      om.acroform.setBakeAppearances(options?.fieldAppearances !== false); // baked unless opted out
      om.acroform.setFieldFont(options?.fieldFont === true);

      for (const [name, value] of Object.entries(fonts)) {
        if (isFontBytes(value)) {
          om.registerCustomFont(name, value);
        } else {
          om.registerCustomFont(name, value.normal, FontStyle.Normal);
          if (value.bold) om.registerCustomFont(name, value.bold, FontStyle.Bold);
          if (value.italic) om.registerCustomFont(name, value.italic, FontStyle.Italic);
          if (value.boldItalic) om.registerCustomFont(name, value.boldItalic, FontStyle.BoldItalic);
        }
      }
      // Version, id and encryption first - they create no objects, and an attachment's stream and name
      // are written below and must already be enciphered. The handler after the version: R6 needs PDF 2.0.
      if (options?.pdfVersion) om.setPdfVersion(options.pdfVersion);
      if (options?.documentId) om.enableDocumentId();
      if (securityHandler) om.setSecurityHandler(securityHandler);
      for (const a of attachments) {
        om.attachFile(a.name, a.data, {
          relationship: a.relationship,
          mimeType: a.mimeType,
          description: a.description,
        });
      }
      // Color-emoji fallback (Document({ emoji })): a font (native vector) or a CDN/image source.
      const emoji = docEmoji.get(doc);
      if (typeof emoji === "string") om.setEmojiFont(emoji);
      else if (emoji && "font" in emoji) om.setEmojiFont(emoji.font);
      else if (emoji && "url" in emoji) om.setEmojiImageSource(emoji.url, emoji.format ?? "png");
      if (options?.xmp) om.setXmpMetadata(options.xmp);
      if (options?.outputIntent) om.setOutputIntent(options.outputIntent);
      if (options?.accessible) {
        om.struct.enabled = true;
        if (options.lang) om.struct.lang = options.lang;
        // Fall back to the document's own title (Document({ meta })) when no explicit title is given.
        const title = options.title ?? meta?.title;
        if (title) om.struct.title = title;
        // Declare PDF/UA-1 in the XMP metadata, unless the caller supplied their own packet.
        if (!options.xmp) om.setXmpMetadata(uaXmp({ title }));
      }
    }
    build(): PDFDocumentElement {
      return doc;
    }
  };
  return { Engine, manager: () => manager };
}

/** Renders a `Document(...)` tree to the raw PDF string. */
export async function renderPdf(doc: PDFDocumentElement, options?: RenderOptions): Promise<string> {
  const { Engine, manager } = await documentFor(doc, options);
  const pdf = await Engine.render();
  const missing = manager()?.getMissingGlyphs() ?? [];
  if (missing.length > 0) options?.onMissingGlyphs?.(missing.map((cp) => String.fromCodePoint(cp)));
  return pdf;
}

/** What `measure` offers the element, and where its fonts and text defaults come from. */
export interface MeasureOptions {
  /** The width offered, in points. Left out, the element takes its natural width - a text one line. */
  width?: number;
  /** The height offered, in points. Left out, it is unbounded. */
  height?: number;
  /** Measure as part of this document: its fonts (`addFont`), emoji source and text defaults. */
  document?: PDFDocumentElement;
  /** Fonts as `renderPdf` takes them, added to the document's. */
  fonts?: RenderOptions["fonts"];
  /** As in `renderPdf`: on by default. */
  kerning?: boolean;
}

/**
 * How big `element` is in the space offered, without rendering anything - the size a parent offering
 * that space would give it: `await measure(Text(note, { size: 11 }), { width: 300 })`. It measures with
 * the same setup a render uses, so the size is the size drawn, and the element stays free to be placed.
 */
export async function measure(
  element: PDFElement,
  options: MeasureOptions = {},
): Promise<{ width: number; height: number }> {
  const doc = options.document ?? Document([]);
  const { Engine, manager } = await documentFor(doc, {
    fonts: options.fonts,
    kerning: options.kerning,
  });
  new Engine(); // sets the object manager up: fonts, kerning, emoji
  const om = manager()!;
  const resources = await prepareLayout(element, om);
  const constraints = BoxConstraints.loose(options.width ?? Infinity, options.height ?? Infinity);
  const ctx = layoutContext(doc, om);
  let size = element.measure(constraints, ctx);
  // What a builder created during the measure is loaded, and the size asked once more - as a render does.
  if (resources.noted.changesSize) {
    await resources.loadNoted();
    size = element.measure(constraints, ctx);
  }
  return { width: size.width, height: size.height };
}

/** Renders a `Document(...)` tree to PDF bytes (e.g. for a download / save dialog). */
export async function renderToBytes(
  doc: PDFDocumentElement,
  options?: RenderOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  // Plain ArrayBuffer-backed, so the bytes drop straight into a Blob/Response (BlobPart needs <ArrayBuffer>).
  return new Uint8Array(getArrayBuffer(await renderPdf(doc, options)));
}

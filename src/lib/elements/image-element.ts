import { reportUnresolvedPercent } from "../layout/unresolved-percent.ts";
import type { RadiusSpec } from "../common/radius.ts";
import {
  readImageDimensions,
  naturalSize,
  type FitAlign,
  type ImageDimensions,
} from "../utils/image-helper.ts";
import { latin1FromBytes } from "../utils/bytes.ts";
import { readFileBytes } from "../platform/node-fs.ts";
import {
  BoxConstraints,
  Offset,
  Size,
  SizingParams,
  extentSpecs,
  resolveSize,
  sizeAtOwnRatio,
  percentBounds,
} from "../layout/box-constraints.ts";
import { LayoutContext, SizedPDFElement } from "./pdf-element.ts";
import { diagnose, pageOf } from "../common/diagnostics.ts";
import type { Resources } from "../load/resources.ts";

// path.extname without node:path (browser-safe): the substring from the last dot, if it sits after the
// last slash (so a dot in a directory name does not count). Enough for image file extensions.
function extname(p: string): string {
  const dot = p.lastIndexOf(".");
  const slash = p.lastIndexOf("/");
  return dot > slash + 1 ? p.slice(dot) : "";
}

export enum BoxFit {
  none = "NONE",
  contain = "CONTAIN",
  cover = "COVER",
  fill = "FILL",
}

export abstract class CustomImage {
  /** Loads the image. `fresh`: a new render begins - a load that failed in an earlier one is tried again. */
  abstract init(fresh?: boolean): void | Promise<void>;
  abstract getImageType(): string | Promise<string>;
  abstract getFileData(): string | Promise<string>;
  abstract getImageDimensions(): Promise<ImageDimensions>;

  /**
   * Its dimensions if its bytes are already in hand (bytes, a local file), else `undefined` - then the
   * Load layer calls `init()` and asks `getImageDimensions()`. Reading a header from memory is all this may do: layout
   * asks it, so an image built during layout (in a `PageBuilder`, a table cell) knows its size too.
   */
  dimensionsNow(): ImageDimensions | undefined {
    return undefined;
  }
}

/** Dimensions read from bytes in hand; a format we cannot read is `undefined` here - the render names it. */
function headerOf(bytes: Uint8Array): ImageDimensions | undefined {
  try {
    return readImageDimensions(bytes);
  } catch {
    return undefined;
  }
}

/**
 * An image from a file path (Node). The file is read HERE, when the image is named - like an SVG or a
 * font file - so a wrong path fails on the line that named it, and layout never waits on a disk.
 */
export class CustomLocalImage extends CustomImage {
  private imagePath: string;
  private fileBuffer: Uint8Array;
  private fileRawData: string;
  private dims?: ImageDimensions; // memoized so the header is read once

  constructor(imagePath: string) {
    super();
    this.imagePath = imagePath;
    try {
      this.fileBuffer = readFileBytes(imagePath);
    } catch (e) {
      throw new Error(
        `@jasy/pdf: could not read the image at ${imagePath}: ${String((e as Error)?.message ?? e)}`,
      );
    }
    this.fileRawData = latin1FromBytes(this.fileBuffer);
  }

  init(): void {}

  async getImageType(): Promise<string> {
    const ext = extname(this.imagePath).toLowerCase();

    switch (ext) {
      case ".jpg":
      case ".jpeg":
        return "DCTDecode"; // For JPEG
      case ".png":
        return "FlateDecode"; // For PNG
      case ".bmp":
        throw new Error("BMP is not directly supported. Please convert to PNG or JPEG.");
      case ".webp":
        throw new Error("WebP is not directly supported. Please convert to PNG or JPEG.");
      default:
        throw new Error(`Unsupported image format: ${ext}`);
    }
  }

  override dimensionsNow(): ImageDimensions | undefined {
    this.dims ??= headerOf(this.fileBuffer);
    return this.dims;
  }

  getFileData(): string {
    return this.fileRawData;
  }

  async getImageDimensions(): Promise<ImageDimensions> {
    this.dims ??= readImageDimensions(this.fileBuffer); // reuse across layout + render
    return this.dims;
  }
}

/**
 * An image straight from raw bytes (a browser upload / fetch, no filesystem). The PDF filter is sniffed
 * from the magic bytes: JPEG embeds raw (DCTDecode, no decode step), PNG is decoded to RGB (FlateDecode).
 */
export class CustomBytesImage extends CustomImage {
  private fileRawData: string;
  private dims?: ImageDimensions; // memoized so the header is read once
  constructor(private bytes: Uint8Array) {
    super();
    this.fileRawData = latin1FromBytes(bytes);
  }

  async init(): Promise<void> {}

  async getImageType(): Promise<string> {
    const b = this.bytes;
    if (b[0] === 0xff && b[1] === 0xd8) return "DCTDecode"; // JPEG
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "FlateDecode"; // PNG
    throw new Error("Unsupported image bytes (only JPEG and PNG are supported).");
  }

  getFileData(): string {
    return this.fileRawData;
  }

  async getImageDimensions(): Promise<ImageDimensions> {
    this.dims ??= readImageDimensions(this.bytes); // reuse across layout + render
    return this.dims;
  }

  override dimensionsNow(): ImageDimensions | undefined {
    this.dims ??= headerOf(this.bytes);
    return this.dims;
  }
}

/** Thrown when an image could not be fetched or is not one we can embed. Always says which URL. */
export class ImageUrlError extends Error {
  constructor(message: string) {
    super(`@jasy/pdf: ${message}`);
  }
}

/** How long an image from a URL may take, and how large it may be - a raster image and an SVG alike. */
export const IMAGE_FETCH_LIMITS = { timeoutMs: 15_000, maxBytes: 32 * 1024 * 1024 };

/** Whether an image source string is an address to fetch rather than a file path. */
export const isImageUrl = (src: string): boolean => /^(https?:|data:)/i.test(src.trim());

/**
 * An image from a URL - `http(s):` or a `data:` URL. It holds only the address: the Load layer fetches
 * it, once per render, with the same timeout and size ceiling as a font, and layout and the renderer
 * read it from there (`Resources`). What it IS comes from its bytes, never from the address, so
 * `.../photo?id=7` works. A dead link stops the render with an `ImageUrlError` naming it.
 */
export class CustomUrlImage extends CustomImage {
  constructor(readonly url: string) {
    super();
  }

  init(): void {}

  private unread(): never {
    throw new Error(
      `@jasy/pdf: the image at ${this.url} is read from the render's loaded resources`,
    );
  }

  getImageType(): string {
    return this.unread();
  }

  getFileData(): string {
    return this.unread();
  }

  getImageDimensions(): Promise<ImageDimensions> {
    return this.unread();
  }
}

interface ImageElementParams {
  image: CustomImage; // binary image data
  width?: number;
  height?: number;
  /** Width as a fraction (0..1) of the offered width instead of a fixed `width` (relative sizing). */
  widthFactor?: number;
  /** Height as a fraction (0..1) of the offered height; see `widthFactor`. */
  heightFactor?: number;
  /** Lower / upper bounds per axis, in points or as a fraction; see `SizingParams`. */
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  minWidthFactor?: number;
  maxWidthFactor?: number;
  minHeightFactor?: number;
  maxHeightFactor?: number;
  /** width / height; overrides the image's OWN ratio (CSS `aspect-ratio`), `fit` then places it. */
  aspectRatio?: number;
  /** How the image fills its box (CSS `object-fit`); `fill` by default, as in CSS. */
  fit?: BoxFit;
  /** Corner radius - one or per corner, points or a fraction of the box; rounds the image box (0 = sharp, default). */
  radius?: RadiusSpec;
  /** Where the image sits in its box when `fit` leaves space or cuts it: 0 = start, 1 = end per axis. */
  align?: FitAlign;
  /** Alternate text for accessibility (tagged PDF). With `alt` the image is a Figure; without, decoration. */
  alt?: string;
}

export class ImageElement extends SizedPDFElement {
  static override readonly displayName: string = "Image";
  private image: CustomImage;
  private widthFactor?: number;
  private heightFactor?: number;
  private fit: BoxFit;
  private radius: RadiusSpec;
  private align?: FitAlign;
  private readonly alt?: string;
  // The requested size (fixed points), kept separate from the laid-out this.width/height so a
  // re-layout (fragmentation measures more than once) still resolves the factor, instead of
  // freezing to the first pass's result. Mirrors ContainerElement / RowElement.
  private requested: { width?: number; height?: number };
  /** min/max/aspectRatio, kept as given so every layout pass re-resolves them. */
  private sizing: SizingParams;

  constructor({
    image,
    width,
    height,
    widthFactor,
    heightFactor,
    fit = BoxFit.fill,
    radius,
    align,
    alt,
    ...sizing
  }: ImageElementParams) {
    // Seed this.width/height from the request so getProps() reflects it before layout; calculateLayout
    // then reads `requested` (never the mutated fields) and overwrites these with the laid-out size.
    super({ x: 0, y: 0, width });

    this.image = image;
    this.height = height;
    this.requested = { width, height };
    this.widthFactor = widthFactor;
    this.heightFactor = heightFactor;
    this.sizing = sizing;
    this.fit = fit;
    this.radius = radius ?? 0;
    this.align = align;
    this.alt = alt;
  }

  /**
   * Its own size in points: read from bytes in hand, or from what the Load layer loaded (`Resources`).
   * Not loaded yet, it is noted there - `forSize` when the layout waits for it, so the driver lays out
   * again once it is in.
   */
  private ownSize(
    ctx: LayoutContext,
    forSize: boolean,
  ): { width: number; height: number } | undefined {
    return this.ownFrom(ctx.metrics?.resources, forSize);
  }

  /** Notes what it needs loaded, before anything is laid out - the same question layout asks. */
  noteLoads(resources: Resources): void {
    this.ownFrom(resources, true);
  }

  private ownFrom(
    resources: Resources | undefined,
    forSize: boolean,
  ): { width: number; height: number } | undefined {
    const image = this.image;
    if (image instanceof CustomUrlImage) {
      const dims = resources?.image(image.url, forSize)?.dimensionsNow();
      return dims && naturalSize(dims);
    }
    // Asked even when the image knows its size: its `init()` still has to run before it is drawn.
    const now = image.dimensionsNow();
    const dims = now ?? resources?.ownImage(image, forSize);
    if (now) resources?.ownImage(image, false);
    return dims && naturalSize(dims);
  }

  override relativeSizeFactor(horizontal: boolean): number | undefined {
    return horizontal ? this.widthFactor : this.heightFactor;
  }

  override percentBounds(horizontal: boolean, base: number) {
    return percentBounds(this.sizing, horizontal, base);
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    reportUnresolvedPercent(this, this.specs(), constraints, ctx);
    const size = this.sizeFor(constraints, ctx);
    if (size.guessed) this.reportUnsized(ctx);
    this.x = offset.x;
    this.y = offset.y;
    // Kept as resolved, `undefined` included: the renderer reads an unset axis differently from 0.
    this.width = size.width;
    this.height = size.height;
    return { width: size.width ?? 0, height: size.height ?? 0 };
  }

  protected override computeSize(constraints: BoxConstraints, ctx: LayoutContext): Size {
    const size = this.sizeFor(constraints, ctx);
    return { width: size.width ?? 0, height: size.height ?? 0 };
  }

  /** Its size was needed from the file and the file had not been read: say so, rather than draw it wrong. */
  private reportUnsized(ctx: LayoutContext): void {
    diagnose(ctx.diagnostics, {
      code: "image-unsized",
      severity: "warning",
      message:
        "An image's own size was not known when it was laid out: a CustomImage created anew inside a " +
        "PageBuilder or a LayoutBuilder on every layout cannot be loaded before it is placed. Its open " +
        "side fills what it is offered. Create the image once, outside the builder, or give it a width " +
        "and a height.",
      about: this,
      page: pageOf(ctx),
    });
  }

  /** What it was asked for, per axis. */
  private specs() {
    return extentSpecs({
      ...this.sizing,
      width: this.requested.width,
      height: this.requested.height,
      widthFactor: this.widthFactor,
      heightFactor: this.heightFactor,
    });
  }

  /** Its size under these constraints - the one computation both `measure` and layout use. `guessed`:
   *  a side that would have followed the file's own size did not, because that size was unknown. */
  private sizeFor(
    constraints: BoxConstraints,
    ctx: LayoutContext,
  ): {
    width?: number;
    height?: number;
    guessed?: boolean;
  } {
    // Relative sizing: a fixed size or a fraction of the offered box (fraction only in a bounded axis).
    // Read from `requested` (not this.width/height, which we overwrite below) so every pass re-resolves.
    const specs = this.specs();
    // An explicit `aspectRatio` wins over the image's own.
    const resolved = resolveSize(specs.width, specs.height, this.sizing.aspectRatio, constraints);
    let w = resolved.width;
    let h = resolved.height;
    const bounds = resolved.constraints;

    // Its own ratio fills an open axis. Only an open axis waits for the file.
    const own = this.ownSize(ctx, w === undefined || h === undefined);
    if (this.sizing.aspectRatio === undefined && own && own.width > 0 && own.height > 0) {
      ({ width: w, height: h } = sizeAtOwnRatio(w, h, own, bounds));
    }
    const guessed = own === undefined && (w === undefined || h === undefined);

    // Still unpinned (no intrinsic size known): a bounded axis fills; an unbounded one takes the image's
    // own extent (`naturalSize`). Read from `requested`, never the mutated this.width/height.
    const width =
      w ??
      (bounds.hasBoundedWidth
        ? bounds.maxWidth
        : (this.requested.width ?? this.ownExtent(own, bounds, "width")));
    const height =
      h ??
      (bounds.hasBoundedHeight
        ? bounds.maxHeight
        : (this.requested.height ?? this.ownExtent(own, bounds, "height")));

    // Top-left coordinates; the fit logic (renderer) and the Y-flip (seam) run later.
    return { width, height, guessed };
  }

  /** The image's own extent on one axis, clamped by its min/max; unknown until it is loaded. */
  private ownExtent(
    own: { width: number; height: number } | undefined,
    bounds: BoxConstraints,
    axis: "width" | "height",
  ): number | undefined {
    const extent = own?.[axis];
    if (extent === undefined) return undefined;
    return axis === "width" ? bounds.constrainWidth(extent) : bounds.constrainHeight(extent);
  }

  override getProps() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      image: this.image,
      fit: this.fit,
      radius: this.radius,
      align: this.align,
      alt: this.alt,
    };
  }
}

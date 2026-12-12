import { reportUnresolvedPercent } from "../layout/unresolved-percent.ts";
import { readFileBytes } from "../platform/node-fs.ts";
import { SvgParseError, svgSize, svgToIr, type SvgSize } from "../svg/index.ts";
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
import { isImageUrl } from "./image-element.ts";
import type { Resources } from "../load/resources.ts";

/** Markup, a URL (`http(s):`, `data:`), a file path (Node only), or the file's bytes. */
export type SvgSource = string | Uint8Array;

interface SvgElementParams extends SizingParams {
  source: SvgSource;
  /** Width/height as a fraction (0..1) of the offered box, for `"50%"`. */
  widthFactor?: number;
  heightFactor?: number;
  /** Alternate text for the tagged structure tree; makes the drawing a Figure rather than decoration. */
  alt?: string;
}

/** Markup is recognised by its first non-space character - anything else is treated as a path. */
const looksLikeMarkup = (value: string): boolean => /^\s*[<﻿]/.test(value);

/**
 * Reads the file, or says what went wrong in the caller's terms. A string that is neither markup nor
 * a readable path would otherwise surface as a bare `ENOENT`, which never mentions that the argument
 * was taken as a PATH in the first place.
 */
function readSource(path: string): Uint8Array {
  try {
    return readFileBytes(path);
  } catch (error) {
    const shown = path.length > 80 ? `${path.slice(0, 77)}...` : path;
    throw new SvgParseError(
      `could not read "${shown}" as an SVG file. It does not start with "<", so it was taken as a ` +
        `path: ${(error as Error).message}`,
    );
  }
}

/**
 * An SVG drawing placed in the layout like an image.
 *
 * Unlike a bitmap it needs no decoder, so its intrinsic size is known SYNCHRONOUSLY, in the
 * constructor - which also means a broken file fails on the line that asked for it rather than deep
 * inside a later render, the same bargain `addFont` makes. An SVG from a URL is the exception: like
 * an image from a URL it is fetched by the Load layer (`Resources`) and read from there, and a dead
 * link stops the render naming it.
 */
export class SvgElement extends SizedPDFElement {
  static override readonly displayName: string = "Svg";
  private source?: string;
  private intrinsic?: SvgSize;
  private readonly url?: string;
  private alt?: string;
  private requested: { width?: number; height?: number };
  private sizing: SizingParams;
  private widthFactor?: number;
  private heightFactor?: number;

  constructor(params: SvgElementParams) {
    super({ x: 0, y: 0, width: params.width, height: params.height });
    const { source, alt, widthFactor, heightFactor, ...sizing } = params;
    this.widthFactor = widthFactor;
    this.heightFactor = heightFactor;
    if (typeof source === "string" && isImageUrl(source)) this.url = source;
    else
      this.parse(
        typeof source === "string"
          ? looksLikeMarkup(source)
            ? source
            : new TextDecoder().decode(readSource(source))
          : new TextDecoder().decode(source),
      );
    this.alt = alt;
    this.sizing = sizing;
    this.requested = { width: params.width, height: params.height };
  }

  /**
   * Parsed on purpose where the source is given: an unreadable file is an error where it was NAMED,
   * not inside a render three call frames later. The whole document is walked, not just its root, so
   * an element outside the subset surfaces here too. A logo parses in well under a millisecond.
   */
  private parse(source: string): void {
    this.intrinsic = svgSize(source);
    svgToIr(source, { x: 0, y: 0, width: 1, height: 1 });
    this.source = source;
  }

  override getProps() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      source: this.source,
      url: this.url,
      intrinsic: this.intrinsic,
      alt: this.alt,
    };
  }

  override percentBounds(horizontal: boolean, base: number) {
    return percentBounds(this.sizing, horizontal, base);
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    reportUnresolvedPercent(this, this.specs(), constraints, ctx);
    const size = this.sizeFor(constraints, ctx);
    this.x = offset.x;
    this.y = offset.y;
    this.width = size.width;
    this.height = size.height;
    return size;
  }

  protected override computeSize(constraints: BoxConstraints, ctx: LayoutContext): Size {
    return this.sizeFor(constraints, ctx);
  }

  /** Its own size: parsed from markup in hand, or from what the Load layer fetched - noted if not yet. */
  private own(ctx: LayoutContext, forSize: boolean): SvgSize | undefined {
    return this.ownFrom(ctx.metrics?.resources, forSize);
  }

  /** Notes what it needs loaded, before anything is laid out - the same question layout asks. */
  noteLoads(resources: Resources): void {
    this.ownFrom(resources, true);
  }

  private ownFrom(resources: Resources | undefined, forSize: boolean): SvgSize | undefined {
    if (this.url === undefined) return this.intrinsic;
    return resources?.svg(this.url, forSize)?.size;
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

  /** Its size under these constraints - the one computation both `measure` and layout use. */
  private sizeFor(constraints: BoxConstraints, ctx: LayoutContext): Size {
    const specs = this.specs();
    const resolved = resolveSize(specs.width, specs.height, this.sizing.aspectRatio, constraints);
    let w = resolved.width;
    let h = resolved.height;
    const bounds = resolved.constraints;

    // Its own ratio fills an open axis, as for a bitmap - which needs a decode pass for it; an SVG
    // knows it from its viewBox. Unsized, it is its own size scaled down to fit: a 24pt icon stays 24pt.
    const intrinsic = this.own(ctx, w === undefined || h === undefined) ?? { width: 0, height: 0 };
    if (this.sizing.aspectRatio === undefined && intrinsic.width > 0 && intrinsic.height > 0) {
      ({ width: w, height: h } = sizeAtOwnRatio(w, h, intrinsic, bounds));
    }

    return {
      width: w ?? bounds.constrainWidth(intrinsic.width),
      height: h ?? bounds.constrainHeight(intrinsic.height),
    };
  }
}

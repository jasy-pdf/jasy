import { reportUnresolvedPercent } from "../layout/unresolved-percent.ts";
import {
  BoxConstraints,
  Offset,
  Size,
  SizingParams,
  extentSpecs,
  resolveSize,
  percentBounds,
} from "../layout/box-constraints.ts";
import type { CanvasPainter, CanvasSize } from "../canvas/painter.ts";
import { LayoutContext, SizedPDFElement } from "./pdf-element.ts";

/** What the user draws. Runs at RENDER time, once the box is known. */
export type CanvasPaint = (painter: CanvasPainter, size: CanvasSize) => void;

interface CanvasElementParams extends SizingParams {
  paint: CanvasPaint;
  widthFactor?: number;
  heightFactor?: number;
  /** Alternate text (tagged PDF): with it the drawing is a Figure, without it decoration. */
  alt?: string;
}

/**
 * A box in the layout that the caller draws into.
 *
 * It has no children and no intrinsic size, so unlike an image it FILLS what it is offered when no
 * size is given - there is nothing to derive one from. That is also why the callback is handed the
 * resolved size: a drawing written against `size.width` works at any box.
 */
export class CanvasElement extends SizedPDFElement {
  static override readonly displayName: string = "Canvas";
  private paintFn: CanvasPaint;
  private alt?: string;
  private requested: { width?: number; height?: number };
  private sizing: SizingParams;
  private widthFactor?: number;
  private heightFactor?: number;

  constructor(params: CanvasElementParams) {
    super({ x: 0, y: 0, width: params.width, height: params.height });
    const { paint, alt, widthFactor, heightFactor, ...sizing } = params;
    this.paintFn = paint;
    this.alt = alt;
    this.widthFactor = widthFactor;
    this.heightFactor = heightFactor;
    this.sizing = sizing;
    this.requested = { width: params.width, height: params.height };
  }

  override getProps() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      paint: this.paintFn,
      alt: this.alt,
    };
  }

  override percentBounds(horizontal: boolean, base: number) {
    return percentBounds(this.sizing, horizontal, base);
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    reportUnresolvedPercent(this, this.specs(), constraints, ctx);
    const size = this.sizeFor(constraints);
    this.x = offset.x;
    this.y = offset.y;
    this.width = size.width;
    this.height = size.height;
    return size;
  }

  protected override computeSize(constraints: BoxConstraints): Size {
    return this.sizeFor(constraints);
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
  private sizeFor(constraints: BoxConstraints): Size {
    const specs = this.specs();
    const resolved = resolveSize(specs.width, specs.height, this.sizing.aspectRatio, constraints);
    const bounds = resolved.constraints;

    return {
      width: resolved.width ?? (bounds.hasBoundedWidth ? bounds.maxWidth : 0),
      height: resolved.height ?? (bounds.hasBoundedHeight ? bounds.maxHeight : 0),
    };
  }
}

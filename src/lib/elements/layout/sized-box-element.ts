import { reportUnresolvedPercent } from "../../layout/unresolved-percent.ts";
import {
  BoxConstraints,
  Offset,
  Size,
  extentSpecs,
  resolveSize,
  percentBounds,
} from "../../layout/box-constraints.ts";
import { Fragmentable, FragmentResult, isFragmentable } from "../../layout/fragmentation.ts";
import { LayoutContext, PDFElement, SizedPDFElement } from "../pdf-element.ts";

interface SizedBoxElementParams {
  child?: PDFElement;
  width?: number;
  height?: number;
  /** A fraction (0..1) of the offered width or height, instead of points. */
  widthFactor?: number;
  heightFactor?: number;
}

/**
 * Flutter's `SizedBox`: a size of its own that it FORCES on its child on every axis it sets - the
 * child's own size there gives way, where a Box lets it keep it. An axis it leaves open is the child's.
 * Empty, it holds the space. It draws nothing.
 */
export class SizedBoxElement extends SizedPDFElement implements Fragmentable {
  static override readonly displayName: string = "SizedBox";
  private readonly child?: PDFElement;
  private readonly sizing: Omit<SizedBoxElementParams, "child">;

  constructor({ child, ...sizing }: SizedBoxElementParams) {
    super({ x: 0, y: 0 });
    this.child = child;
    this.sizing = sizing;
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    reportUnresolvedPercent(this, extentSpecs(this.sizing), constraints, ctx);
    const size = this.sizeWith(constraints, ctx, "layout");
    this.x = offset.x;
    this.y = offset.y;
    this.width = size.width;
    this.height = size.height;
    return size;
  }

  protected override computeSize(constraints: BoxConstraints, ctx: LayoutContext): Size {
    return this.sizeWith(constraints, ctx, "measure");
  }

  /** The one sizing path: `layout` places the child at this box's top-left, `measure` only sizes it. */
  private sizeWith(constraints: BoxConstraints, ctx: LayoutContext, mode: "layout" | "measure") {
    const { width: w, height: h } = resolveSize(
      extentSpecs(this.sizing).width,
      extentSpecs(this.sizing).height,
      undefined,
      constraints,
    );
    if (!this.child) return constraints.constrain({ width: w ?? 0, height: h ?? 0 });
    const forced = new BoxConstraints(
      w ?? 0,
      w ?? constraints.maxWidth,
      h ?? 0,
      h ?? constraints.maxHeight,
    );
    const child =
      mode === "layout"
        ? this.child.calculateLayout(forced, { x: 0, y: 0 }, ctx)
        : this.child.measure(forced, ctx);
    return constraints.constrain({ width: w ?? child.width, height: h ?? child.height });
  }

  /** Its height is its own when it sets one; otherwise the child's, which may need a bound. */
  override needsBoundedMain(horizontal: boolean): boolean {
    const own = horizontal ? this.sizing.width : this.sizing.height;
    if (own !== undefined) return false;
    return this.child?.needsBoundedMain(horizontal) ?? false;
  }

  override relativeSizeFactor(horizontal: boolean): number | undefined {
    return horizontal ? this.sizing.widthFactor : this.sizing.heightFactor;
  }

  override percentBounds(horizontal: boolean, base: number) {
    return percentBounds(this.sizing, horizontal, base);
  }

  override layoutChildren(): readonly PDFElement[] {
    return this.child ? [this.child] : [];
  }

  override isPageBreak(width: number, ctx: LayoutContext): boolean {
    return this.child?.isPageBreak(this.childWidth(width), ctx) ?? false;
  }

  override isColumnBreak(width: number, ctx: LayoutContext): boolean {
    return this.child?.isColumnBreak(this.childWidth(width), ctx) ?? false;
  }

  override hasForcedBreak(width: number, ctx: LayoutContext): boolean {
    return this.child?.hasForcedBreak(this.childWidth(width), ctx) ?? false;
  }

  override breaksBefore(width: number, ctx: LayoutContext): boolean {
    return this.child?.breaksBefore(this.childWidth(width), ctx) ?? false;
  }

  override breaksAfter(width: number, ctx: LayoutContext): boolean {
    return this.child?.breaksAfter(this.childWidth(width), ctx) ?? false;
  }

  /** A set height is one box, moved whole; with the height left to the child it splits as the child. */
  canFragment(): boolean {
    const ownHeight = this.sizing.height !== undefined || this.sizing.heightFactor !== undefined;
    return !ownHeight && this.child !== undefined && isFragmentable(this.child);
  }

  fragment(maxHeight: number, width: number, ctx: LayoutContext): FragmentResult {
    if (!this.canFragment() || !isFragmentable(this.child!))
      return { fitted: null, remainder: this };
    const split = this.child.fragment(maxHeight, this.childWidth(width), ctx);
    const wrap = (piece: PDFElement | null) =>
      piece === null
        ? null
        : piece === this.child
          ? this
          : new SizedBoxElement({ ...this.sizing, child: piece }).asPieceOf(this);
    return {
      fitted: wrap(split.fitted),
      remainder: wrap(split.remainder),
      forceBreak: split.forceBreak,
    };
  }

  /** The width its child is laid out at in a region `width` wide: its own where it sets one. */
  private childWidth(width: number): number {
    const own = resolveSize(
      extentSpecs(this.sizing).width,
      {},
      undefined,
      BoxConstraints.loose(width, Infinity),
    ).width;
    return own ?? width;
  }

  override getProps() {
    // No `child` key when empty: tree walks take a `child` prop for a wrapper's subtree.
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      ...(this.child ? { child: this.child } : {}),
    };
  }
}

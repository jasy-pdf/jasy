import { reportUnresolvedPercent } from "../layout/unresolved-percent.ts";
import { widthRules } from "../layout/box-constraints.ts";
import type { RadiusSpec } from "../common/radius.ts";
import type { GradientInput } from "../common/gradient.ts";
import { Color } from "../common/color.ts";
import {
  BoxConstraints,
  Offset,
  Size,
  SizingParams,
  extentSpecs,
  resolveSize,
  percentBounds,
} from "../layout/box-constraints.ts";
import { stackMinIntrinsic, withDeclaredExtent } from "../layout/min-intrinsic.ts";
import { positionedIn } from "./layout/positioned-element.ts";
import { PaddingElement } from "./layout/padding-element.ts";
import {
  Fragmentable,
  FragmentResult,
  childrenForceBreak,
  insetContext,
  packChildren,
  packedUnchanged,
  splitSliced,
} from "../layout/fragmentation.ts";
import {
  LayoutContext,
  PDFElement,
  PositioningFrame,
  SizedElement,
  SizedPDFElement,
  WithChildren,
  withPaddingBase,
} from "./pdf-element.ts";

/** Per-side border colors. When set, each present side is stroked individually (sharp
 *  corners), instead of the uniform `color` border - this is what enables grid lines. */
export interface SideBorders {
  top?: Color;
  right?: Color;
  bottom?: Color;
  left?: Color;
}

/** Where a border is painted: centered on the box edge, or inside the box (as CSS paints it). */
export type BorderAlign = "center" | "inside";

/**
 * How a box split across pages is decorated (CSS `box-decoration-break`): every piece a whole box with
 * its own border, padding and corners (`"clone"`), or one box cut apart, open where it was cut
 * (`"slice"`).
 */
export type DecorationBreak = "clone" | "slice";

/** The edges of a piece of a sliced box that were cut open: no border, no padding, no rounded corner. */
export interface OpenEdges {
  top: boolean;
  bottom: boolean;
}

interface RectangleElementParams extends SizedElement, WithChildren {
  color?: Color;
  /** Solid color, or a box-relative gradient the renderer resolves against this box. */
  backgroundColor?: Color | GradientInput;
  borderWidth?: number;
  /** `"center"` (default) strokes the border on the box edge, half of it outside; `"inside"` paints
   *  it within the box. Layout reserves the full width inside either way. */
  borderAlign?: BorderAlign;
  /** Corner radius - one for all four corners, or per corner; points or a fraction of the box. 0 = sharp (default). */
  radius?: RadiusSpec;
  /** Individual side borders; overrides the uniform `color` border when present. */
  sideBorders?: SideBorders;
  /** When true, this box is a positioning frame for `Positioned` descendants (CSS `relative`). */
  relative?: boolean;
  /** `"hidden"` crops children inside the border (CSS `overflow: hidden`); `"visible"` (default) lets a
   *  `Positioned` child spill over the edge. */
  overflow?: "hidden" | "visible";
  /** Width as a fraction (0..1) of the offered width, instead of a fixed `width` (CSS `50%`). Only
   *  resolves in a bounded region; an explicit `width` wins over it. */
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
  /** width / height; derives whichever axis is left open (CSS `aspect-ratio`). */
  aspectRatio?: number;
  /** Start this box on a fresh page (CSS `break-before: page`). */
  breakBefore?: boolean;
  /** Start everything after this box on a fresh page (CSS `break-after: page`). */
  breakAfter?: boolean;
  /** How a piece of the box on each page is decorated, when it splits (default `"clone"`). */
  decorationBreak?: DecorationBreak;
}

const CLOSED: OpenEdges = { top: false, bottom: false };

export class RectangleElement extends SizedPDFElement implements Fragmentable {
  static override readonly displayName: string = "Box";
  private children: PDFElement[] = [];
  private color: Color;
  private backgroundColor?: Color | GradientInput;
  private borderWidth: number;
  private borderAlign: BorderAlign;
  private radius: RadiusSpec;
  private sideBorders?: SideBorders;
  private relative: boolean;
  private overflow: "hidden" | "visible";
  private breakBefore: boolean;
  private breakAfter: boolean;
  private decorationBreak: DecorationBreak;
  /** Set on the pieces of a sliced box only. */
  private open: OpenEdges = CLOSED;

  private sizeMemory!: { x: number; y: number } & SizingParams;

  constructor({
    children = [],
    color = new Color(0, 0, 0),
    backgroundColor,
    borderWidth,
    borderAlign,
    width,
    height,
    radius,
    sideBorders,
    relative,
    overflow,
    breakBefore,
    breakAfter,
    decorationBreak,
    ...sizing
  }: RectangleElementParams) {
    super({ x: 0, y: 0, width, height });

    this.children = children;
    this.color = color;
    this.backgroundColor = backgroundColor;
    // `?? 1` (not `|| 1`) so an explicit `0` means "no border" instead of snapping to 1.
    this.borderWidth = borderWidth ?? 1;
    this.borderAlign = borderAlign ?? "center";
    this.radius = radius ?? 0;
    this.sideBorders = sideBorders;
    this.relative = relative ?? false;
    this.overflow = overflow ?? "visible";
    this.breakBefore = breakBefore ?? false;
    this.breakAfter = breakAfter ?? false;
    this.decorationBreak = decorationBreak ?? "clone";
    this.sizeMemory = { ...sizing, x: 0, y: 0, width, height };
  }

  /** The border above and below the content: none on an edge a slice cut open. */
  private get insetTop(): number {
    return this.open.top ? 0 : this.borderWidth;
  }
  private get insetBottom(): number {
    return this.open.bottom ? 0 : this.borderWidth;
  }

  // A break before the FIRST child is a break before this stack (CSS propagates it): the whole stack
  // moves to the next page, instead of leaving an empty piece - or an empty border - behind.
  override breaksBefore(width: number, ctx: LayoutContext): boolean {
    if (this.breakBefore) return true;
    const first = this.children[0];
    if (!first) return false;
    const inside = this.inside(width, ctx);
    return first.breaksBefore(inside.width, inside.ctx);
  }

  override breaksAfter(): boolean {
    return this.breakAfter;
  }

  override declaresBreak(): boolean {
    return this.breakBefore || this.breakAfter;
  }

  /**
   * Where its children are packed in a region `width` wide: inside the border of the box's own width
   * (fixed, %, min/max resolved against the region - the same sizing path as `measure`).
   */
  private inside(width: number, ctx: LayoutContext): { width: number; ctx: LayoutContext } {
    const boxWidth = this.measure(BoxConstraints.loose(width, Infinity), ctx).width;
    return {
      width: Math.max(0, boxWidth - 2 * this.borderWidth),
      ctx: insetContext(this.paddingContext(ctx, width), this.insetTop + this.insetBottom),
    };
  }

  /**
   * Splits the bordered box across pages. The children stack is packed into the space left after
   * reserving the border on top and bottom. `"clone"`: every fragment gets its own full border and
   * shrink-wraps its own content (content + 2*border), so the border hugs the text instead of filling
   * the page. `"slice"`: a fragment is open where it was cut - no border there, and down to the cut.
   * An explicit box height is intentionally overridden here - a split box is sized by what it actually
   * holds on each page.
   */
  fragment(maxHeight: number, width: number, ctx: LayoutContext): FragmentResult {
    const inside = this.inside(width, ctx);
    const innerWidth = inside.width;
    // Border-box: the content is inset by the border on top and bottom, so a fragment
    // holding `c` of content is `c + top + bottom` tall. (Derived, not a fudge factor.)
    const pack = (bottomOpen: boolean) =>
      packChildren(
        this.children,
        maxHeight - this.insetTop - (bottomOpen ? 0 : this.insetBottom),
        innerWidth,
        inside.ctx,
      );
    const childCtx = this.paddingContext(ctx, width);
    const contentHeight = (kids: PDFElement[]): number =>
      kids.reduce(
        (sum, child) =>
          sum + child.measure(BoxConstraints.loose(innerWidth, Infinity), childCtx).height,
        0,
      );
    // A Flow measures 0 here (it fills whatever it is given), so it never fits by measure.
    const fitsClosed = () =>
      !this.needsRegion() &&
      contentHeight(this.children) <= maxHeight - this.insetTop - this.insetBottom;
    const slice = this.decorationBreak === "slice";
    const { fitted, remainder, forceBreak } =
      slice && this.insetBottom > 0 ? splitSliced(pack, fitsClosed) : pack(false);
    // Fits with no forced cut: return the whole box unchanged. A trailing forced break is the
    // exception - fall through so the box is rebuilt from the packed children (without the consumed
    // break marker), rather than handing back the original that still holds it.
    if (remainder.length === 0 && !forceBreak && packedUnchanged(this.children, fitted)) {
      // The content fits, but a fixed height may not - such a box cannot shrink, so it moves on whole.
      const own = this.measure(BoxConstraints.loose(width, Infinity), ctx).height;
      return own <= maxHeight
        ? { fitted: this, remainder: null }
        : { fitted: null, remainder: this };
    }
    // Nothing fit below the content above: move on whole, not as an empty bordered box.
    if (fitted.length === 0 && !forceBreak) return { fitted: null, remainder: this };

    const cut = slice && remainder.length > 0;
    const fittedOpen = { top: this.open.top, bottom: cut || this.open.bottom };
    const fittedInsets =
      (fittedOpen.top ? 0 : this.borderWidth) + (fittedOpen.bottom ? 0 : this.borderWidth);
    // A cut piece reaches down to the cut, as in a browser: the box goes on from the page's end, not
    // from below its last line.
    const fittedHeight = cut ? maxHeight : contentHeight(fitted) + fittedInsets;
    return {
      fitted: this.cloneWithChildren(fitted, fittedHeight, fittedOpen),
      // A trailing forced break leaves nothing to carry over: no remainder box, no extra page.
      // Only the CONTINUATION carries `breakAfter` (a box that splits still breaks after its LAST
      // fragment, not its first); `breakBefore` is dropped, already honored before the split.
      // It gets no height, as a Column's piece does: it is sized where it lands, which may be a
      // narrower or wider region (a Flow's), or one that gives a region-sized rest its height.
      remainder:
        remainder.length === 0
          ? null
          : this.cloneWithChildren(
              remainder,
              undefined,
              { top: slice || this.open.top, bottom: this.open.bottom },
              this.breakAfter,
            ),
      forceBreak,
    };
  }

  override hasForcedBreak(width: number, ctx: LayoutContext): boolean {
    const inside = this.inside(width, ctx);
    return childrenForceBreak(this.children, inside.width, inside.ctx);
  }

  private cloneWithChildren(
    children: PDFElement[],
    height: number | undefined,
    open: OpenEdges,
    breakAfter = false,
  ): RectangleElement {
    const piece = new RectangleElement({
      x: 0,
      y: 0,
      ...widthRules(this.sizeMemory),
      // A split box is sized by its per-page content (height passed in), so the height rules are
      // intentionally dropped here - box-decoration-break, same as an explicit height.
      height,
      children,
      color: this.color,
      backgroundColor: this.backgroundColor,
      borderWidth: this.borderWidth,
      borderAlign: this.borderAlign,
      radius: this.radius,
      sideBorders: this.sideBorders,
      relative: this.relative,
      overflow: this.overflow,
      breakAfter,
      decorationBreak: this.decorationBreak,
    });
    if (open.top || open.bottom) piece.open = open;
    return piece.asPieceOf(this);
  }

  override relativeSizeFactor(horizontal: boolean): number | undefined {
    return horizontal ? this.sizeMemory.widthFactor : this.sizeMemory.heightFactor;
  }

  override percentBounds(horizontal: boolean, base: number) {
    return percentBounds(this.sizeMemory, horizontal, base);
  }

  override maxExtent(horizontal: boolean): number {
    return (horizontal ? this.sizeMemory.maxWidth : this.sizeMemory.maxHeight) ?? Infinity;
  }

  /** A box has no flex children of its own, but it must not swallow the need of the stack inside it: a
   *  `Spacer` in a box can only resolve if the box itself was given a bounded extent to pass down. With an
   *  explicit size on an axis the box already knows its extent there and asks for nothing. */
  override needsBoundedMain(horizontal: boolean): boolean {
    const requested = horizontal
      ? [this.sizeMemory.width, this.sizeMemory.widthFactor]
      : [this.sizeMemory.height, this.sizeMemory.heightFactor];
    if (requested.some((v) => v !== undefined)) return false;
    return this.children.some((c) => c.needsBoundedMain(horizontal));
  }

  /** As a Column: a height of its own is the region; without one, a region-sized child needs the page's. */
  override needsRegion(): boolean {
    if (this.sizeMemory.height !== undefined || this.sizeMemory.heightFactor !== undefined) {
      return false;
    }
    return this.children.some((c) => c.needsRegion());
  }

  /** A Box's own padding resolves a percentage against its containing block, not against the inner
   *  width it hands its children - so it is told: the base a surrounding Row set, else what the Box was
   *  offered. Neither (an unbounded offer outside a Row) leaves the Box's own width. */
  private paddingContext(ctx: LayoutContext, offered: number): LayoutContext {
    if (!this.hasPercentPadding()) return withPaddingBase(ctx, undefined);
    return withPaddingBase(
      ctx,
      ctx.boxPaddingBase ?? (Number.isFinite(offered) ? offered : undefined),
    );
  }

  override hasPercentPadding(): boolean {
    const own = this.children[0];
    return own instanceof PaddingElement && own.ofBox && own.hasPercentSide;
  }

  /** A Box stacks its children vertically inside its border, which is on both sides of the axis. */
  override minIntrinsicMain(horizontal: boolean, ctx: LayoutContext): number {
    const border = horizontal ? 2 * this.borderWidth : this.insetTop + this.insetBottom;
    const content = stackMinIntrinsic(this.children, 0, !horizontal, horizontal, ctx) + border;
    return withDeclaredExtent(
      content,
      horizontal ? this.sizeMemory.width : this.sizeMemory.height,
      horizontal ? this.sizeMemory.minWidth : this.sizeMemory.minHeight,
    );
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    reportUnresolvedPercent(this, extentSpecs(this.sizeMemory), constraints, ctx);
    return this.sizeWith(constraints, ctx, offset);
  }

  protected override computeSize(constraints: BoxConstraints, ctx: LayoutContext): Size {
    return this.sizeWith(constraints, ctx, null);
  }

  /**
   * The one sizing path. With an `offset` it lays the children out and keeps its geometry; with
   * `null` it only measures - no field written, no child placed, no frame drained.
   */
  private sizeWith(constraints: BoxConstraints, ctx: LayoutContext, offset: Offset | null): Size {
    // An explicit extent is a fixed point size or a fraction of the offered box (relative sizing);
    // the fraction only resolves in a bounded region. `undefined` = fill / shrink-wrap below.
    const specs = extentSpecs(this.sizeMemory);
    const resolved = resolveSize(
      specs.width,
      specs.height,
      this.sizeMemory.aspectRatio,
      constraints,
    );
    const explicitWidth = resolved.width;
    const explicitHeight = resolved.height;
    // min/max come back as narrowed constraints, so the fill and shrink-wrap paths below obey them too.
    const bounds = resolved.constraints;

    // Width: an explicit size wins (clamped), else fill the offered box. (Without this a
    // fixed box would balloon to the parent's size.)
    // Whether there is a region to fill is decided by the constraints we were GIVEN: a `maxWidth` caps
    // a box, it does not turn a shrink-wrapping one into a filling one (CSS `max-width` does not either).
    let width =
      explicitWidth !== undefined
        ? bounds.constrainWidth(explicitWidth)
        : constraints.hasBoundedWidth
          ? bounds.maxWidth
          : undefined;
    // Width shrink-wrap: no explicit width AND an unbounded region (e.g. a `Box` badge inside a
    // `Positioned`). Resolved after the children are measured, just below.
    const shrinkWrapWidth = explicitWidth === undefined && !constraints.hasBoundedWidth;
    // Height: explicit wins; otherwise FILL a bounded region (e.g. inside an Expanded) but
    // SHRINK-WRAP the content in an unbounded one (a note box in a stack). Shrink-wrap is
    // resolved after the children are measured, just below.
    const shrinkWrapHeight = explicitHeight === undefined && !constraints.hasBoundedHeight;
    let height =
      explicitHeight !== undefined
        ? bounds.constrainHeight(explicitHeight)
        : constraints.hasBoundedHeight
          ? bounds.maxHeight
          : undefined;
    const x = this.sizeMemory.x + (offset?.x ?? 0);
    const y = this.sizeMemory.y + (offset?.y ?? 0);

    // A `relative` box is a positioning frame: its subtree is told it has one, and once the box is
    // sized it lays out the `Positioned` descendants against itself (below). Measuring places
    // nothing, so it needs no frame. A plain box leaves `ctx` untouched.
    const frame: PositioningFrame | undefined =
      this.relative && offset
        ? { origin: { x: 0, y: 0 }, size: { width: 0, height: 0 } }
        : undefined;
    const childCtx: LayoutContext = this.paddingContext(
      frame ? { ...ctx, frame } : ctx,
      constraints.maxWidth,
    );

    // Lay out children stacked inside the border (inset by the border width). Width is finalized here;
    // height is left unbounded so each child sizes to its own content - EXCEPT for a child that cannot
    // lay itself out without a bound (a stack holding an `Expanded`/`Spacer`). That one gets the height
    // still free inside the box, so its flex child has real leftover space instead of an infinite one.
    const innerWidth = shrinkWrapWidth
      ? Infinity
      : Math.max(0, (width ?? 0) - 2 * this.borderWidth);
    const innerHeight = shrinkWrapHeight
      ? Infinity
      : Math.max(0, (height ?? 0) - this.insetTop - this.insetBottom);
    let contentWidth = 0;
    let contentHeight = 0;
    // Children are placed relative to this box's top-left, inside the border.
    let yCursor = this.insetTop;
    for (const child of this.children) {
      const consumed = yCursor - this.insetTop;
      // Same rule the flex helper applies: a child gets a finite main extent when it cannot lay itself
      // out without one - a stack holding an `Expanded`/`Spacer`, or a child sized as a percentage of us.
      const needsBound =
        child.needsBoundedMain(false) || child.relativeSizeFactor(false) !== undefined;
      const childHeight = needsBound
        ? Math.max(0, innerHeight - consumed) // Infinity - consumed stays Infinity, as it should
        : Infinity;
      const childConstraints = BoxConstraints.loose(innerWidth, childHeight);
      const childSize = offset
        ? child.calculateLayout(childConstraints, { x: this.borderWidth, y: yCursor }, childCtx)
        : child.measure(childConstraints, childCtx);
      yCursor += childSize.height;
      contentHeight += childSize.height;
      contentWidth = Math.max(contentWidth, childSize.width);
    }

    // No explicit width and no bounded region: shrink-wrap to the widest child.
    // Clamped, so a min/max still applies to a box that sized itself to its content.
    if (shrinkWrapWidth) width = bounds.constrainWidth(contentWidth + 2 * this.borderWidth);
    // A ratio on a shrink-wrapping box can only be applied HERE: before the children were measured
    // there was no width to derive the height from.
    const ratio = this.sizeMemory.aspectRatio;
    const ratioSizesHeight =
      ratio !== undefined && ratio > 0 && shrinkWrapWidth && shrinkWrapHeight;
    // No explicit height and no bounded region: the border hugs its content.
    if (ratioSizesHeight) height = bounds.constrainHeight((width ?? 0) / ratio);
    else if (shrinkWrapHeight)
      height = bounds.constrainHeight(contentHeight + this.insetTop + this.insetBottom);

    if (offset) {
      this.x = x;
      this.y = y;
      this.width = width;
      this.height = height;
    }

    // The box is sized now: place its out-of-flow `Positioned` descendants inside the border, where
    // its flow content starts too (Flutter's Container, CSS's padding box). Each is drawn at its own
    // place in the tree (tree order).
    if (frame) {
      const b = this.borderWidth;
      const inside = {
        width: Math.max(0, (width ?? 0) - 2 * b),
        height: Math.max(0, (height ?? 0) - this.insetTop - this.insetBottom),
      };
      for (const p of positionedIn(this.children))
        p.placeIn(inside, childCtx, { x: b, y: this.insetTop });
    }

    // Border-box model: width/height ARE the outer box (the rect we draw); the content
    // is inset by the border on every side. Report the honest box size - no phantom
    // border added on (that asymmetric "+border" was the source of the magic-3 fudge in
    // fragment). Top-left coordinates; the Y-flip happens at the IR -> backend seam.
    return {
      width: width ?? 0,
      height: height ?? 0,
    };
  }

  override isPositioningFrame(): boolean {
    return this.relative;
  }

  /** Sorts the `zIndex` of the `Positioned` below it: a frame does, and so does a clip - what it crops
   *  stays cropped, whatever its `zIndex`. */
  isStackingContext(): boolean {
    return this.relative || this.overflow === "hidden";
  }

  override layoutChildren(): readonly PDFElement[] {
    return this.children ?? [];
  }

  override getProps() {
    return {
      x: this.x,
      y: this.y,
      width: this.width!,
      height: this.height,
      children: this.children,
      color: this.color,
      backgroundColor: this.backgroundColor,
      borderWidth: this.borderWidth,
      borderAlign: this.borderAlign,
      radius: this.radius,
      sideBorders: this.sideBorders,
      overflow: this.overflow,
      relative: this.relative,
      open: this.open,
    };
  }
}

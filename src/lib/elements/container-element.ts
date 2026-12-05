import { reportUnresolvedPercent } from "../layout/unresolved-percent.ts";
import { widthRules } from "../layout/box-constraints.ts";
import { flexibleOf } from "../layout/flex-item.ts";
import { FlexLayoutHelper, VERTICAL_AXIS, type FlexMode } from "../layout/flex-layout.ts";
import type { MainAlign, CrossAlign } from "../layout/alignment.ts";
import { stackMinIntrinsic, withDeclaredExtent } from "../layout/min-intrinsic.ts";
import {
  BoxConstraints,
  Offset,
  Size,
  SizingParams,
  extentSpecs,
  resolveSize,
  percentBounds,
} from "../layout/box-constraints.ts";
import {
  Fragmentable,
  FragmentResult,
  childrenForceBreak,
  packChildren,
  packedUnchanged,
} from "../layout/fragmentation.ts";
import {
  LayoutContext,
  PDFElement,
  SizedElement,
  SizedPDFElement,
  WithChildren,
  withPaddingBase,
} from "./pdf-element.ts";

interface ContainerElementParams extends SizedElement, WithChildren {
  /** Space between children. */
  gap?: number;
  /** Vertical distribution of the children (main axis). */
  main?: MainAlign;
  /** Horizontal alignment of each child (cross axis); defaults to `stretch`. */
  cross?: CrossAlign;
  /** Lay the children out backwards along the main axis (CSS `row-reverse`). */
  reverse?: boolean;
  /** Let the children flow onto further lines when they do not fit (CSS `flex-wrap`). */
  wrap?: boolean;
  /** How the block of wrapped lines sits across the axis (CSS `align-content`). */
  alignContent?: MainAlign;
  /** Width/height as a fraction (0..1) of the offered box instead of `width`/`height` (relative sizing). */
  widthFactor?: number;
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
  /** Start this stack on a fresh page (CSS `break-before: page`). */
  breakBefore?: boolean;
  /** Start everything after this stack on a fresh page (CSS `break-after: page`). */
  breakAfter?: boolean;
}

export class ContainerElement extends SizedPDFElement implements Fragmentable {
  static override readonly displayName: string = "Column";
  private children: PDFElement[];
  private gap: number;
  private main: MainAlign;
  private cross: CrossAlign;
  private reverse: boolean;
  private wrap: boolean;
  private alignContent?: MainAlign;
  private breakBefore: boolean;
  private breakAfter: boolean;
  // The requested size, snapshot at construction so re-layouts (fragmentation measuring, which
  // mutate this.width/height) still see what the user asked for. `undefined` = fill / shrink-wrap.
  private requested!: SizingParams;

  constructor({
    x,
    y,
    width,
    height,
    children,
    gap,
    main,
    cross,
    reverse,
    wrap,
    alignContent,
    breakBefore,
    breakAfter,
    ...sizing
  }: ContainerElementParams) {
    super({ x, y, width, height });

    this.children = children;
    this.gap = gap ?? 0;
    this.main = main ?? "start";
    this.cross = cross ?? "stretch";
    this.reverse = reverse ?? false;
    this.wrap = wrap ?? false;
    this.alignContent = alignContent;
    this.requested = { ...sizing, width, height };
    this.breakBefore = breakBefore ?? false;
    this.breakAfter = breakAfter ?? false;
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
   * Splits the vertical stack across pages. Children are measured against the content
   * width and packed until one would exceed `maxHeight`. That straddling child is itself
   * fragmented if it can be (Slice 1: a text paragraph splits at line boxes); otherwise
   * it moves whole. Everything after the break spills into the remainder. Progress is
   * guaranteed: if nothing fit on the page, the straddling child is forced on (it
   * overflows) so the next region always makes headway.
   *
   * Flex children make the container absorb the leftover space, so it never overflows -
   * in that case we don't fragment and hand the whole container back as `fitted`.
   */
  override hasForcedBreak(width: number, ctx: LayoutContext): boolean {
    const inside = this.inside(width, ctx);
    return childrenForceBreak(this.children, inside.width, inside.ctx);
  }

  /**
   * Where its children are packed in a region `width` wide. The width the column is drawn at: its own
   * rules (fixed, %, min/max) resolved against the region, the same sizing path as `measure`.
   */
  private inside(width: number, ctx: LayoutContext): { width: number; ctx: LayoutContext } {
    return {
      width: this.measure(BoxConstraints.loose(width, Infinity), ctx).width,
      ctx: withPaddingBase(ctx, undefined),
    };
  }

  fragment(maxHeight: number, width: number, ctx: LayoutContext): FragmentResult {
    const inside = this.inside(width, ctx);
    const { fitted, remainder, forceBreak } = packChildren(
      this.children,
      maxHeight,
      inside.width,
      inside.ctx,
      this.gap,
    );
    // Fits as one region with no forced cut: hand the whole container back so the page renders
    // unchanged (its normal layout distributes flex / fills the page). A forced break is excluded
    // here even when nothing follows it (a trailing `PageBreak`): return the packed children, which
    // no longer hold the consumed break marker, so it does not leak into the render pass.
    if (remainder.length === 0 && !forceBreak && packedUnchanged(this.children, fitted)) {
      return { fitted: this, remainder: null };
    }
    // Nothing fit below the content above: move on whole, not as an empty shell left behind.
    if (fitted.length === 0 && !forceBreak) return { fitted: null, remainder: this };

    return {
      fitted: this.cloneWithChildren(fitted),
      // Only the CONTINUATION carries `breakAfter`, so a stack that splits across pages still breaks
      // after its LAST fragment (not after the first one). `breakBefore` is dropped on both: it was
      // already honoured by the parent before this stack was ever fragmented.
      remainder: remainder.length === 0 ? null : this.cloneWithChildren(remainder, this.breakAfter),
      forceBreak,
    };
  }

  private cloneWithChildren(children: PDFElement[], breakAfter = false): ContainerElement {
    return new ContainerElement({
      x: this.x,
      y: this.y,
      // Carry the WIDTH rules (a %-width or max-width column keeps them on every page); the height is
      // intentionally dropped so each fragment shrink-wraps to the content it actually holds.
      ...widthRules(this.requested),
      children,
      gap: this.gap,
      main: this.main,
      cross: this.cross,
      reverse: this.reverse,
      wrap: this.wrap,
      alignContent: this.alignContent,
      breakAfter,
    }).asPieceOf(this);
  }

  override relativeSizeFactor(horizontal: boolean): number | undefined {
    return horizontal ? this.requested.widthFactor : this.requested.heightFactor;
  }

  override percentBounds(horizontal: boolean, base: number) {
    return percentBounds(this.requested, horizontal, base);
  }

  override maxExtent(horizontal: boolean): number {
    return (horizontal ? this.requested.maxWidth : this.requested.maxHeight) ?? Infinity;
  }

  /**
   * A Column stacks vertically, so a flex child of its OWN only ever needs a bounded height. But the need
   * also propagates: a `Spacer` two levels down is just as unable to resolve against an infinite axis, so
   * we ask the children too - on both axes, since a nested Row's `Spacer` needs a bounded WIDTH and a
   * Column nested in a Row is exactly where that width goes missing.
   *
   * An explicit extent on an axis short-circuits it: the element already knows how big it is there, and
   * with no flex descendant nothing needs distributing, so it keeps shrink-wrapping. That is what leaves
   * every existing layout untouched.
   */
  override needsBoundedMain(horizontal: boolean): boolean {
    const requested = horizontal
      ? [this.requested.width, this.requested.widthFactor]
      : [this.requested.height, this.requested.heightFactor];
    if (requested.some((v) => v !== undefined)) return false;
    const ownFlexChild = !horizontal && this.children.some((c) => flexibleOf(c) !== undefined);
    return ownFlexChild || this.children.some((c) => c.needsBoundedMain(horizontal));
  }

  /** A height of its own is a region already; without one, a region-sized child needs the page's. */
  override needsRegion(): boolean {
    if (this.requested.height !== undefined || this.requested.heightFactor !== undefined)
      return false;
    return this.children.some((c) => c.needsRegion());
  }

  /** A Column stacks vertically, so widths overlap and heights add up. */
  override minIntrinsicMain(horizontal: boolean, ctx: LayoutContext): number {
    const content = stackMinIntrinsic(
      this.children,
      this.gap,
      !horizontal,
      horizontal,
      ctx,
      this.wrap,
    );
    return withDeclaredExtent(
      content,
      horizontal ? this.requested.width : this.requested.height,
      horizontal ? this.requested.minWidth : this.requested.minHeight,
    );
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    this.x = offset.x;
    this.y = offset.y;
    reportUnresolvedPercent(this, extentSpecs(this.requested), constraints, ctx);
    const size = this.sizeWith(constraints, ctx, "layout");
    this.width = size.width;
    this.height = size.height;
    return size;
  }

  protected override computeSize(constraints: BoxConstraints, ctx: LayoutContext): Size {
    return this.sizeWith(constraints, ctx, "measure");
  }

  /** The one sizing path: `layout` places the children (relative to this box), `measure` only sizes them. */
  private sizeWith(constraints: BoxConstraints, ctx: LayoutContext, mode: FlexMode): Size {
    // Relative sizing: a pinned extent (fixed points or a fraction of the offered box, clamped into
    // the constraints) wins; else fill a bounded axis; else stay `undefined` and shrink-wrap below.
    // A Column nested in a Row gets unbounded width - passing 0 there would collapse children to 0.
    const specs = extentSpecs(this.requested);
    const resolved = resolveSize(
      specs.width,
      specs.height,
      this.requested.aspectRatio,
      constraints,
    );
    const { width: explicitWidth, height: explicitHeight, constraints: bounds } = resolved;
    // Fill-or-shrink-wrap is decided by the constraints we were GIVEN; a min/max only caps the result.
    const boundedWidth =
      explicitWidth !== undefined
        ? bounds.constrainWidth(explicitWidth)
        : constraints.hasBoundedWidth
          ? bounds.maxWidth
          : undefined;
    const boundedHeight =
      explicitHeight !== undefined
        ? bounds.constrainHeight(explicitHeight)
        : constraints.hasBoundedHeight
          ? bounds.maxHeight
          : undefined;

    // Vertical stack: cross = width (children fill it), main = height (the stacking extent).
    const crossAvail = boundedWidth ?? Infinity;
    const mainAvail = boundedHeight ?? Infinity;

    let result = { mainUsed: 0, crossUsed: 0 };
    if (this.children) {
      // Vertical flex stack (main = height, cross = width). The shared helper measures
      // fixed children, distributes the leftover to flex children, and places everything
      // in source order.
      result = FlexLayoutHelper.layout(
        this.children,
        VERTICAL_AXIS,
        mainAvail,
        crossAvail,
        {
          gap: this.gap,
          main: this.main,
          cross: this.cross,
          reverse: this.reverse,
          wrap: this.wrap,
          alignContent: this.alignContent,
        },
        // A Row's width is for its own children; these resolve against this column, what it offers.
        withPaddingBase(ctx, undefined),
        mode,
      );
    }

    // Pinned/bounded axis takes that extent; an unbounded one shrink-wraps to the children (height =
    // the stack, width = the widest child). Top-left coordinates; the container draws nothing, and
    // the Y-flip happens once at the IR -> backend seam.
    return { width: boundedWidth ?? result.crossUsed, height: boundedHeight ?? result.mainUsed };
  }

  override layoutChildren(): readonly PDFElement[] {
    return this.children ?? [];
  }

  override getProps(): ContainerElementParams {
    return {
      x: this.x,
      y: this.y,
      width: this.width!,
      height: this.height,
      children: this.children,
      gap: this.gap,
      main: this.main,
      cross: this.cross,
    };
  }
}

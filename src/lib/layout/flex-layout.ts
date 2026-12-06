import { alignSelfOf, flexibleOf, flexShrinkOf, orderOf } from "./flex-item.ts";
import { PDFElement, LayoutContext, type FlexiblePDFElement } from "../elements/pdf-element.ts";
import { BoxConstraints, NoRoomError, Offset, Size } from "./box-constraints.ts";

/** `layout` places every child (one `calculateLayout` each); `measure` only sizes, with no side effects. */
export type FlexMode = "layout" | "measure";

const sameConstraints = (a: BoxConstraints, b: BoxConstraints) =>
  a.minWidth === b.minWidth &&
  a.maxWidth === b.maxWidth &&
  a.minHeight === b.minHeight &&
  a.maxHeight === b.maxHeight &&
  a.percentWidth === b.percentWidth &&
  a.percentHeight === b.percentHeight;

import type { CrossAlign, MainAlign } from "./alignment.ts";

/**
 * Maps the abstract MAIN/CROSS axes onto concrete width/height + x/y, so one flex
 * algorithm drives both a vertical Column (main = height) and a horizontal Row
 * (main = width). "main" is the stacking direction; "cross" is perpendicular.
 */
export interface FlexAxis {
  /** Whether the MAIN (stacking) axis is horizontal - i.e. this is a Row. Used to ask a child for the
   *  right relative-size factor (width vs height) when resolving a percentage child. */
  mainHorizontal: boolean;
  mainOf(size: Size): number;
  crossOf(size: Size): number;
  /**
   * Constraints for a fixed child: the main extent is unbounded by default (the child takes its
   * natural size); the cross extent is ALWAYS capped to what the line offers. The cap is a hard
   * ceiling regardless of `cross` alignment - it is what guarantees nothing ever overflows
   * (a paragraph wraps at the column width instead of running one line off the page). A
   * child smaller than the cap keeps its size and is positioned by `crossOffset`; a child
   * that wants to fill (Container, Text) fills the cap. So `stretch` vs `start/center/end`
   * differ only in where a smaller child sits, never in the ceiling.
   *
   * `mainMax` bounds the main axis too (default unbounded): passed only for a PERCENTAGE child, so its
   * `width: "50%"` can resolve against the space the line offers its items. A plain child keeps the
   * unbounded main axis and shrink-wraps as before.
   */
  measureConstraints(crossAvail: number, mainMax?: number): BoxConstraints;
  /** Constraints for a flex child: its main extent is SET (it fills its share, whatever size it asked
   *  for), across it is an ordinary child. Its `%` resolves against `percentBase`, the line. */
  flexConstraints(mainExtent: number, crossAvail: number, percentBase?: number): BoxConstraints;
  /** Offset (from the stack's top-left) of a child at main position `mainPos`, cross `crossPos`. */
  offsetAt(mainPos: number, crossPos: number): Offset;
}

/** An unbounded line has nothing for a `%` to resolve against; the child keeps its own max. */
const finite = (base: number | undefined) => (base === Infinity ? undefined : base);

export const VERTICAL_AXIS: FlexAxis = {
  mainHorizontal: false,
  mainOf: (s) => s.height,
  crossOf: (s) => s.width,
  measureConstraints: (crossAvail, mainMax = Infinity) => BoxConstraints.loose(crossAvail, mainMax),
  flexConstraints: (mainExtent, crossAvail, percentBase) =>
    new BoxConstraints(0, crossAvail, mainExtent, mainExtent, undefined, finite(percentBase)),
  offsetAt: (mainPos, crossPos) => ({ x: crossPos, y: mainPos }),
};

export const HORIZONTAL_AXIS: FlexAxis = {
  mainHorizontal: true,
  mainOf: (s) => s.width,
  crossOf: (s) => s.height,
  measureConstraints: (crossAvail, mainMax = Infinity) => BoxConstraints.loose(mainMax, crossAvail),
  flexConstraints: (mainExtent, crossAvail, percentBase) =>
    new BoxConstraints(mainExtent, mainExtent, 0, crossAvail, finite(percentBase)),
  offsetAt: (mainPos, crossPos) => ({ x: mainPos, y: crossPos }),
};

/** Cross-axis offset of a child of size `childCross` within `crossExtent`. */
function crossOffset(align: CrossAlign, crossExtent: number, childCross: number): number {
  if (align === "center") return Math.max(0, (crossExtent - childCross) / 2);
  if (align === "end") return Math.max(0, crossExtent - childCross);
  return 0; // start, stretch (stretch fills, so no offset)
}

export interface FlexOptions {
  gap?: number;
  main?: MainAlign;
  cross?: CrossAlign;
  /** Lay the children out along the main axis backwards (CSS `row-reverse` / `column-reverse`). */
  reverse?: boolean;
  /** Let the children flow onto further lines when they do not fit (CSS `flex-wrap: wrap`). */
  wrap?: boolean;
  /** How the BLOCK of wrapped lines sits across the axis (CSS `align-content`). Default `start`. */
  alignContent?: MainAlign;
}

/**
 * The order children are LAID OUT in: by `order` (lowest first, ties keeping source order), then
 * reversed if the container asks for it. The element tree itself is never touched, so the reading order
 * a tagged PDF exposes stays the source order - which is what CSS says too.
 *
 * `sort` is stable in every engine we target, so equal `order` values keep their source positions and a
 * container where nobody sets one comes back with the identical array.
 */
function inLayoutOrder(children: PDFElement[], reverse: boolean): PDFElement[] {
  const ordered = children.some((c) => orderOf(c) !== 0)
    ? [...children].sort((a, b) => orderOf(a) - orderOf(b))
    : children;
  return reverse ? [...ordered].reverse() : ordered;
}

/**
 * The main-axis alignment as the container means it. Reversed, the axis runs from the other end: `start`
 * is where the first child of the REVERSED order sits - the right of a Row, the bottom of a Column (CSS
 * `row-reverse` with `flex-start`, Flutter's `MainAxisAlignment.start` on a reversed axis). `center`,
 * `between` and `around` are symmetric and stay.
 */
function mainAlignOf(options: FlexOptions): MainAlign {
  const main = options.main ?? "start";
  if (!options.reverse) return main;
  return main === "start" ? "end" : main === "end" ? "start" : main;
}

export class FlexLayoutHelper {
  /**
   * Lays out the children along `axis`, on one line or several.
   *
   * Without `wrap` this is the single-line engine and nothing about it changed - the call goes
   * straight through, which is what keeps every existing document byte-identical. With `wrap` the
   * children are split into lines first and the SAME engine runs once per line.
   */
  static layout(
    children: PDFElement[],
    axis: FlexAxis,
    mainAvail: number,
    crossAvail: number,
    options: FlexOptions,
    ctx: LayoutContext,
    mode: FlexMode = "layout",
  ): { mainUsed: number; crossUsed: number; widestLine?: number } {
    if (!options.wrap || children.length === 0 || !Number.isFinite(mainAvail)) {
      // An unbounded main axis has no edge to wrap at, so wrapping there is meaningless, not an error.
      return FlexLayoutHelper.layoutLine(
        children,
        axis,
        mainAvail,
        crossAvail,
        0,
        options,
        ctx,
        mode,
      );
    }
    return FlexLayoutHelper.layoutWrapped(
      children,
      axis,
      mainAvail,
      crossAvail,
      options,
      ctx,
      mode,
    );
  }

  /**
   * The wrapping path: split into lines, lay each one out, then place the lines across the axis.
   *
   * Lines are laid out TWICE - once to learn how tall each is, once at its final cross position. That
   * is the same measure-then-place shape the single-line engine already uses, and it is what
   * `alignContent` needs: the block of lines can only be centred once its total is known.
   */
  private static layoutWrapped(
    children: PDFElement[],
    axis: FlexAxis,
    mainAvail: number,
    crossAvail: number,
    options: FlexOptions,
    ctx: LayoutContext,
    mode: FlexMode,
  ): { mainUsed: number; crossUsed: number; widestLine: number } {
    const gap = options.gap ?? 0;
    const ordered = inLayoutOrder(children, options.reverse ?? false);

    // Which children share a line. A child counts with its natural main extent; a flex child with its
    // BASIS, which is 0 unless it asked for one - so it never forces a break by itself. A PERCENTAGE
    // child's size depends on how many gaps the line ends up with, so it is asked again for every
    // candidate membership. A plain child's extent does not, so it is measured ONCE and remembered -
    // otherwise each membership probe re-lays every child already on the line (O(n^2) subtree layouts).
    const measured = new Map<PDFElement, number>();
    const contentFloors = new Map<PDFElement, number>();
    const naturalMain = (child: PDFElement, base: number): number => {
      const flexible = flexibleOf(child);
      // A `%` min or max is a bound, not a size: it clamps what was measured, or a flex child's basis.
      const bounds = base !== Infinity ? child.percentBounds(axis.mainHorizontal, base) : undefined;
      const clamp = (extent: number) => (bounds ? clampInto(extent, bounds) : extent);
      if (flexible) {
        // Counted as the line will hold it: its basis, between its floor and its ceiling. What its
        // content needs is the same for every candidate line, so it is asked once.
        let content = contentFloors.get(child);
        if (content === undefined) {
          content = contentFloor(child, axis, crossAvail, ctx);
          contentFloors.set(child, content);
        }
        const { floor, ceil } = flexLimits(child, axis, base, content);
        return Math.max(floor, Math.min(flexible.getBasis(base), ceil));
      }
      const factor = child.relativeSizeFactor(axis.mainHorizontal);
      if (factor !== undefined) return base * factor;
      let main = measured.get(child);
      if (main === undefined) {
        // Measured UNCAPPED, the same way the single-line engine measures a plain child. Handing the
        // line width in as a cap would silently squash a child wider than the line - CSS lets such a
        // child overflow, and so does our own non-wrapping path. A stack holding a Spacer counts with
        // its content too: its Spacer only grows into what is left once the line is laid out.
        main = axis.mainOf(child.measure(axis.measureConstraints(crossAvail, Infinity), ctx));
        measured.set(child, main);
      }
      return clamp(main);
    };

    /** What a line of these children would occupy, resolving every `%` against ITS gap count. */
    const lineExtent = (members: PDFElement[]): number => {
      const gaps = Math.max(0, members.length - 1) * gap;
      const base = Math.max(0, mainAvail - gaps);
      return members.reduce((n, c) => n + naturalMain(c, base), 0) + gaps;
    };

    const lines: PDFElement[][] = [[]];
    for (const child of ordered) {
      const current = lines[lines.length - 1];
      // A child wider than a whole line still gets one of its own rather than an empty line before it.
      if (current.length > 0 && lineExtent([...current, child]) > mainAvail) {
        lines.push([child]);
      } else {
        current.push(child);
      }
    }

    // Each line keeps SOURCE order internally: the ordering was applied above, and applying it again
    // per line would reverse twice.
    const lineOptions = { ...options, wrap: false, reverse: false, main: mainAlignOf(options) };
    const measureAt = (line: PDFElement[], cross: number) =>
      FlexLayoutHelper.layoutLine(
        line,
        axis,
        mainAvail,
        cross,
        0,
        lineOptions,
        ctx,
        "measure",
        true,
      );
    // Across a Column a child gets the column's width, as a block does in CSS (a paragraph wraps inside
    // it); across a Row it is as tall as its content. Either way the line is only as big as what is on
    // it, so `stretch` fills the line and not the container. A region-sized child (a Flow) has no
    // content height: its line shares what the other lines leave of the Row's height.
    const regionLine = (line: PDFElement[]) =>
      axis.mainHorizontal && line.some((c) => c.needsRegion());
    const measure = lines.map((line) =>
      regionLine(line) ? null : measureAt(line, axis.mainHorizontal ? Infinity : crossAvail),
    );
    const regionLines = lines.filter(regionLine).length;
    if (regionLines > 0) {
      const taken =
        measure.reduce((n, m) => n + (m?.crossUsed ?? 0), 0) + Math.max(0, lines.length - 1) * gap;
      const share = Math.max(0, crossAvail - taken) / regionLines;
      lines.forEach((line, i) => {
        if (regionLine(line)) measure[i] = measureAt(line, share);
      });
    }
    const sized = measure as { mainUsed: number; crossUsed: number }[];

    const heights = sized.map((m) => m.crossUsed);
    const totalCross = heights.reduce((n, h) => n + h, 0) + Math.max(0, lines.length - 1) * gap;

    // `alignContent` distributes the BLOCK of lines across the axis, using the same vocabulary the main
    // axis uses. Only meaningful in a bounded cross axis with room left over.
    const slack = Number.isFinite(crossAvail) ? crossAvail - totalCross : 0;
    const align = options.alignContent ?? "start";
    let cursor = 0;
    let between = gap;
    if (slack > 0) {
      if (align === "center") cursor += slack / 2;
      else if (align === "end") cursor += slack;
      else if (align === "between" && lines.length > 1) between = gap + slack / (lines.length - 1);
      else if (align === "around") {
        const unit = slack / lines.length;
        cursor += unit / 2;
        between = gap + unit;
      }
    }

    lines.forEach((line, i) => {
      FlexLayoutHelper.layoutLine(
        line,
        axis,
        mainAvail,
        heights[i], // the line's own extent, so `stretch` fills the line and not the container
        cursor,
        lineOptions,
        ctx,
        mode,
      );
      cursor += heights[i];
      if (i < lines.length - 1) cursor += between;
    });

    return {
      mainUsed: mainAvail,
      crossUsed: Math.max(totalCross, cursor),
      // A child wider than the line runs past it, in a line of its own.
      widestLine: Math.max(...sized.map((m) => m.mainUsed)),
    };
  }

  /**
   * Lays out ONE flex line along `axis` and places every child. Fixed children take their natural main
   * extent; flex children split the leftover by their `flex`; `gap` goes between children. `main`
   * distributes leftover when nothing flexes; `cross` positions or stretches each child across the line.
   * Returns the main extent consumed and the cross extent occupied.
   *
   * The steps run in this order, and the order is part of the result: `leftover` is taken after the
   * shrink and before the share, and the main-axis spacing reads exactly that value.
   */
  private static layoutLine(
    children: PDFElement[],
    axis: FlexAxis,
    mainAvail: number,
    crossAvail: number,
    crossOrigin: number,
    options: FlexOptions,
    ctx: LayoutContext,
    mode: FlexMode,
    // The line's cross extent is its content, not `crossAvail`: one line of a wrapping container.
    crossFromContent = false,
  ): { mainUsed: number; crossUsed: number } {
    const gap = options.gap ?? 0;
    const ordered = inLayoutOrder(children, options.reverse ?? false);
    const totalGap = Math.max(0, ordered.length - 1) * gap;
    const line: FlexLine = {
      children: ordered,
      axis,
      mainAvail,
      crossAvail,
      ctx,
      totalGap,
      // The main extent a percentage child resolves against: the line minus the gaps between its items,
      // so N children at (100/N)% + gaps fit exactly (the flexbox `width: 33%` + gap trap). Only finite
      // on a bounded main axis - a fraction of an unbounded one has no meaning, so `%` shrink-wraps.
      percentBase: mainAvail !== Infinity ? Math.max(0, mainAvail - totalGap) : Infinity,
      fixedMain: 0,
      crossUsed: 0,
      totalFlex: 0,
      totalBasis: 0,
      sizes: new Map(),
      under: new Map(),
      shrunkCap: new Map(),
      sharedCap: new Map(),
      shrunkBasis: new Map(),
      flexFloor: new Map(),
      flexCeil: new Map(),
      flexExtent: new Map(),
      bounds: new Map(),
    };

    measureLine(line);
    shrinkLine(line);
    const leftover = mainAvail - line.fixedMain - line.totalBasis - totalGap;
    // A flex child on an UNBOUNDED main axis has no leftover space to claim. It must collapse to zero,
    // never to `Infinity`: an infinite extent would become the offset of every following sibling and get
    // written into the content stream verbatim, silently corrupting the page from that point on.
    const remaining = Number.isFinite(leftover) ? Math.max(leftover, 0) : 0;
    const weight = shareLeftover(line, remaining);
    const spacing = mainSpacing(
      mainAlignOf(options),
      gap,
      ordered.length,
      mainAvail,
      leftover,
      weight,
    );
    shareFlex(line, weight, remaining);
    measureFlex(line, options.cross ?? "stretch");
    // The cross extent children align within: the bounded line size, else the tallest child.
    const crossExtent = crossAvail !== Infinity && !crossFromContent ? crossAvail : line.crossUsed;
    return placeLine(line, options.cross ?? "stretch", crossExtent, crossOrigin, spacing, mode);
  }
}

/** One flex line while it is being settled: what the steps below have measured so far. */
interface FlexLine {
  readonly children: PDFElement[];
  readonly axis: FlexAxis;
  readonly mainAvail: number;
  readonly crossAvail: number;
  readonly ctx: LayoutContext;
  readonly totalGap: number;
  readonly percentBase: number;
  /** Main extent of the fixed children, and the tallest cross extent measured. */
  fixedMain: number;
  crossUsed: number;
  /** The flex children's `flex` and `basis`, summed. */
  totalFlex: number;
  totalBasis: number;
  /** Each child's measured size and the constraints it answers, so placing can reuse it. */
  readonly sizes: Map<PDFElement, Size>;
  readonly under: Map<PDFElement, BoxConstraints>;
  /** Main caps set by the shrink and by the share; a shrunk cap wins. */
  readonly shrunkCap: Map<PDFElement, number>;
  readonly sharedCap: Map<PDFElement, number>;
  /** A flex child's basis after the shrink, when it gave some back. */
  readonly shrunkBasis: Map<PDFElement, number>;
  /** A flex child's floor (what its content needs, CSS `min-width: auto`) and ceiling (its max size).
   *  Bounded lines only. */
  readonly flexFloor: Map<PDFElement, number>;
  readonly flexCeil: Map<PDFElement, number>;
  /** Each flex child's main extent once the leftover is shared out. */
  readonly flexExtent: Map<PDFElement, number>;
  /** A fixed child's `%` min and max, resolved against the line, and its natural main extent. */
  readonly bounds: Map<PDFElement, { min: number; max: number; natural: number }>;
}

/** A flex child's basis on this line: what it asked for, or less once the line has shrunk it. */
function basisOf(line: FlexLine, child: PDFElement, flexible: FlexiblePDFElement): number {
  return line.shrunkBasis.get(child) ?? flexible.getBasis(line.percentBase);
}

/**
 * The main cap to hand a child: its shrunk or shared cap once the line is settled; `percentBase` for a
 * percentage child, so its fraction resolves; unbounded for everyone else, who keep their natural size.
 */
function mainCapFor(line: FlexLine, child: PDFElement): number {
  const target = line.shrunkCap.get(child) ?? line.sharedCap.get(child);
  if (target !== undefined) return target;
  if (line.percentBase === Infinity) return Infinity;
  return child.relativeSizeFactor(line.axis.mainHorizontal) !== undefined
    ? line.percentBase
    : Infinity;
}

/**
 * A fixed child's constraints on the line. One with a `%` min or max is held at its natural size clamped
 * into those bounds (CSS's hypothetical main size); its min outranks a shrink, as `min-width` does.
 */
function constraintsFor(
  line: FlexLine,
  child: PDFElement,
  crossAvail: number,
  cap = mainCapFor(line, child),
): BoxConstraints {
  const bounds = line.bounds.get(child);
  if (!bounds) return line.axis.measureConstraints(crossAvail, cap);
  // A share of the leftover (a stack holding a Spacer) is grown into; any other cap only shrinks.
  const shared = line.sharedCap.has(child) && !line.shrunkCap.has(child);
  const extent = shared ? cap : Math.min(bounds.natural, cap);
  return line.axis.flexConstraints(clampInto(extent, bounds), crossAvail, line.percentBase);
}

/**
 * What a flex child's content needs on the main axis (CSS `min-width: auto`): its min-content extent,
 * and down a column its content's height, or it would draw over the sibling that follows.
 */
function contentFloor(
  child: PDFElement,
  axis: FlexAxis,
  crossAvail: number,
  ctx: LayoutContext,
): number {
  const height = axis.mainHorizontal
    ? 0
    : axis.mainOf(child.measure(axis.measureConstraints(crossAvail, Infinity), ctx));
  return Math.max(0, child.minIntrinsicMain(axis.mainHorizontal, ctx), height);
}

/** A flex child's floor (its content floor and `%` min) and ceiling (its max, which loses to the floor,
 *  as in CSS) on a line whose `%` resolve against `base`. */
function flexLimits(
  child: PDFElement,
  axis: FlexAxis,
  base: number,
  content: number,
): { floor: number; ceil: number } {
  const bounds = base !== Infinity ? child.percentBounds(axis.mainHorizontal, base) : undefined;
  const floor = Math.max(content, bounds?.min ?? 0);
  const max = Math.min(child.maxExtent(axis.mainHorizontal), bounds?.max ?? Infinity);
  return { floor, ceil: Math.max(floor, max) };
}

/** A min outranks a max, as in CSS. */
function clampInto(extent: number, bounds: { min: number; max: number }): number {
  return Math.max(bounds.min, Math.min(extent, bounds.max));
}

/** Measures `child` and remembers the size with the constraints it answers. */
function measureInto(line: FlexLine, child: PDFElement, constraints: BoxConstraints): Size {
  const size = child.measure(constraints, line.ctx);
  line.sizes.set(child, size);
  line.under.set(child, constraints);
  return size;
}

/** Measures a fixed child again at a new main cap, moving the line's totals with it. */
function remeasure(line: FlexLine, child: PDFElement, cap: number): void {
  const before = line.axis.mainOf(line.sizes.get(child)!);
  const size = measureInto(line, child, constraintsFor(line, child, line.crossAvail, cap));
  line.fixedMain += line.axis.mainOf(size) - before;
  line.crossUsed = Math.max(line.crossUsed, line.axis.crossOf(size));
}

/**
 * Step 1: measure the fixed children (main extent + cross size) and total the flex. A flex child's BASIS
 * is reserved here too: it is main extent the leftover no longer contains, exactly like a fixed child's
 * size. With the default basis of 0 it adds nothing.
 */
function measureLine(line: FlexLine): void {
  const { axis } = line;
  for (const child of line.children) {
    const flexible = flexibleOf(child);
    if (flexible) {
      line.totalFlex += flexible.getFlex();
      line.totalBasis += flexible.getBasis(line.percentBase);
      if (Number.isFinite(line.mainAvail)) {
        const content = contentFloor(child, axis, line.crossAvail, line.ctx);
        const { floor, ceil } = flexLimits(child, axis, line.percentBase, content);
        line.flexFloor.set(child, floor);
        line.flexCeil.set(child, ceil);
      }
      continue;
    }
    const bounds =
      line.percentBase !== Infinity && child.relativeSizeFactor(axis.mainHorizontal) === undefined
        ? child.percentBounds(axis.mainHorizontal, line.percentBase)
        : undefined;
    if (bounds) {
      const natural = axis.mainOf(
        child.measure(axis.measureConstraints(line.crossAvail, Infinity), line.ctx),
      );
      line.bounds.set(child, { ...bounds, natural });
    }
    const size = measureInto(line, child, constraintsFor(line, child, line.crossAvail));
    line.fixedMain += axis.mainOf(size);
    line.crossUsed = Math.max(line.crossUsed, axis.crossOf(size));
  }
}

/**
 * Step 2: the line overflows and some children said they would give space back. CSS weights a shrinker's
 * share by `shrink x its own size`, so a big item yields more than a small one - for a flex child that
 * size is its basis, so a Spacer (basis 0) gives nothing. A flex child counts at least at its floor, so
 * its siblings make room for what it holds. A document that never overflows never gets past the first
 * test.
 */
function shrinkLine(line: FlexLine): void {
  const { axis } = line;
  let reserved = 0;
  for (const [child, floor] of line.flexFloor) {
    reserved += Math.max(0, floor - flexibleOf(child)!.getBasis(line.percentBase));
  }
  const overflow = line.fixedMain + line.totalBasis + reserved + line.totalGap - line.mainAvail;
  if (!Number.isFinite(line.mainAvail) || !(overflow > 0)) return;
  const shrinkers = line.children.filter((c) => {
    if (!(flexShrinkOf(c) > 0)) return false;
    const flexible = flexibleOf(c);
    return !flexible || flexible.getBasis(line.percentBase) > 0;
  });
  if (shrinkers.length === 0) return;

  // Every child is floored at what it can actually hold - its `min-content` extent, which is CSS's
  // automatic `min-width` on a flex item. Without it a badly overflowing line would grind a paragraph
  // down to one word per line. Past that floor a child overflows again, as in a browser.
  const naturalOf = (c: PDFElement) => {
    const flexible = flexibleOf(c);
    return flexible ? flexible.getBasis(line.percentBase) : axis.mainOf(line.sizes.get(c)!);
  };
  const floorOf = new Map<PDFElement, number>(
    shrinkers.map((c) => [
      c,
      // Never above its natural size (the shrink only takes space away) and never below zero (when the
      // GAPS alone outgrow the line, a proportional share asks for more than a child has).
      Math.min(
        naturalOf(c),
        Math.max(
          0,
          c.minIntrinsicMain(axis.mainHorizontal, line.ctx),
          line.bounds.get(c)?.min ?? 0,
          line.flexFloor.get(c) ?? 0,
        ),
      ),
    ]),
  );

  // CSS resolves this iteratively (Flexbox 9.7): a child that lands on its floor is FROZEN there and the
  // share it could not absorb is handed to the rest. A single pass would leave that share unspent.
  const target = new Map<PDFElement, number>(shrinkers.map((c) => [c, naturalOf(c)]));
  const frozen = new Set<PDFElement>();
  let flexible = [...shrinkers];
  // What the frozen ones took off the overflow; the rest is always shared out from scratch.
  let absorbedByFrozen = 0;
  while (flexible.length > 0) {
    const toAbsorb = overflow - absorbedByFrozen;
    if (toAbsorb <= 1e-9) break;
    const weight = (c: PDFElement) => flexShrinkOf(c) * naturalOf(c);
    const totalWeight = flexible.reduce((n, c) => n + weight(c), 0);
    if (totalWeight <= 0) break;
    const froze: PDFElement[] = [];
    for (const child of flexible) {
      const natural = naturalOf(child);
      const floor = floorOf.get(child)!;
      const wanted = natural - (weight(child) / totalWeight) * toAbsorb;
      if (wanted < floor) {
        target.set(child, floor);
        froze.push(child);
        absorbedByFrozen += natural - floor;
      } else {
        target.set(child, wanted);
      }
    }
    if (froze.length === 0) break;
    for (const c of froze) frozen.add(c);
    flexible = flexible.filter((c) => !frozen.has(c));
  }

  for (const child of shrinkers) {
    const capped = target.get(child)!;
    if (capped >= naturalOf(child)) continue;
    if (flexibleOf(child)) {
      // A flex child is measured later, at its basis plus its share; it starts from less.
      line.totalBasis -= naturalOf(child) - capped;
      line.shrunkBasis.set(child, capped);
      continue;
    }
    line.shrunkCap.set(child, capped);
    // Re-measured NOW: a narrower child may wrap to more lines, and the line's cross extent is
    // settled before anything is placed.
    remeasure(line, child, capped);
  }
}

/**
 * Step 3: a stack holding a Spacer grows like an `Expanded` of flex 1 whose basis is its content - it
 * shares what is left with the flex children. Handing it the whole line squeezed its siblings; handing
 * it a share before the line was settled could leave it less than its own content. Returns the total
 * weight the leftover is shared by.
 */
function shareLeftover(line: FlexLine, remaining: number): number {
  const { axis } = line;
  const sharing = line.children.filter(
    (child) =>
      line.percentBase !== Infinity &&
      !flexibleOf(child) &&
      child.relativeSizeFactor(axis.mainHorizontal) === undefined &&
      child.needsBoundedMain(axis.mainHorizontal),
  );
  const weight = line.totalFlex + sharing.length;
  if (!(remaining > 0) || sharing.length === 0) return weight;
  const used = (child: PDFElement) => axis.mainOf(line.sizes.get(child)!);
  const grow = (child: PDFElement, cap: number) => {
    line.sharedCap.set(child, cap);
    remeasure(line, child, cap);
  };
  let pot = (remaining * sharing.length) / weight;
  if (sharing.length === 1) {
    grow(sharing[0]!, used(sharing[0]!) + pot);
    return weight;
  }
  // One that needs less than an even share (content that ends early) takes what it needs and
  // leaves the rest to the others, as CSS freezes a flex item held at its limit. What each needs is asked
  // with all of the room, so none is measured into less than it could have. Asking moves none of the
  // line's totals.
  const ask = (child: PDFElement, cap: number): number => {
    line.sharedCap.set(child, cap);
    return axis.mainOf(child.measure(constraintsFor(line, child, line.crossAvail, cap), line.ctx));
  };
  // A trial size it cannot be laid out in at all (more height can leave less width) answers nothing.
  const tried = (child: PDFElement, cap: number): number | undefined => {
    try {
      return ask(child, cap);
    } catch (error) {
      if (error instanceof NoRoomError) return undefined;
      throw error;
    }
  };
  // A need is what it took of an offer and still takes when given just that: a Region of "50%" takes
  // half of what it is given. It is asked with all of the room and with an even share, and needs the
  // less of the two, as more height can leave it less width. Shared out from the smallest need up, one
  // that held its content in an even share is given at least what it held it in. One that cannot be
  // asked at all leaves the whole line shared evenly, as before any of this.
  const basis = new Map(sharing.map((child) => [child, used(child)]));
  const needAt = (child: PDFElement, offer: number): number => {
    const from = basis.get(child)!;
    const took = (tried(child, from + offer) ?? Infinity) - from;
    if (took >= offer - 1e-6) return Infinity;
    const given = tried(child, from + took);
    return given !== undefined && given >= from + took - 1e-6 ? took : Infinity;
  };
  const need = new Map<PDFElement, number>();
  for (const child of sharing) {
    if (tried(child, basis.get(child)! + pot) === undefined) {
      for (const each of sharing) grow(each, basis.get(each)! + pot / sharing.length);
      return weight;
    }
    const all = needAt(child, pot);
    const even = needAt(child, pot / sharing.length);
    need.set(child, even < all - 1e-6 ? even : all);
  }
  const byNeed = [...sharing].sort((a, b) => need.get(a)! - need.get(b)!);
  byNeed.forEach((child, i) => {
    const share = Math.min(need.get(child)!, pot / (byNeed.length - i));
    pot -= share;
    grow(child, basis.get(child)! + share);
  });
  return weight;
}

/** Step 4: the main-axis distribution - only with nothing to flex and bounded, positive space. */
function mainSpacing(
  main: MainAlign,
  gap: number,
  count: number,
  mainAvail: number,
  leftover: number,
  weight: number,
): { leading: number; between: number } {
  if (weight !== 0 || mainAvail === Infinity || !(leftover > 0))
    return { leading: 0, between: gap };
  if (main === "center") return { leading: leftover / 2, between: gap };
  if (main === "end") return { leading: leftover, between: gap };
  if (main === "between" && count > 1) return { leading: 0, between: gap + leftover / (count - 1) };
  if (main === "around") {
    const unit = leftover / count;
    return { leading: unit / 2, between: gap + unit };
  }
  return { leading: 0, between: gap };
}

/**
 * Step 5: each flex child's main extent - its basis plus its share of the leftover, held between its
 * floor and its ceiling. CSS resolves that iteratively (Flexbox 9.7): clamp everyone, and by the sign of
 * the total change freeze the ones held at their floor (it grew) or at their ceiling (it shrank); the
 * rest share what is left again. Nothing clamped: the plain share.
 */
function shareFlex(line: FlexLine, weight: number, remaining: number): void {
  const items: [PDFElement, FlexiblePDFElement][] = [];
  for (const child of line.children) {
    const flexible = flexibleOf(child);
    if (flexible) items.push([child, flexible]);
  }
  // `totalFlex` is 0 when every flex child asked for `flex: 0` (a pure `flexBasis` slot). The share is
  // then 0/0 - a NaN that becomes the offset of every later sibling. Such a child takes its basis.
  const extentAt = (child: PDFElement, flexible: FlexiblePDFElement, part: number, of: number) =>
    basisOf(line, child, flexible) + (of > 0 ? (flexible.getFlex() / of) * part : 0);
  for (const [child, flexible] of items) {
    line.flexExtent.set(child, extentAt(child, flexible, remaining, weight));
  }
  // The flex children's part of the leftover; a Spacer stack's share (`shareLeftover`) stays its own.
  let pot = weight > 0 ? (remaining * line.totalFlex) / weight : 0;
  let active = items;
  for (;;) {
    let change = 0;
    const clamped = new Map<PDFElement, number>();
    for (const [child] of active) {
      const extent = line.flexExtent.get(child)!;
      const held = Math.min(
        Math.max(extent, line.flexFloor.get(child) ?? 0),
        line.flexCeil.get(child) ?? Infinity,
      );
      if (held !== extent) clamped.set(child, held);
      change += held - extent;
    }
    if (clamped.size === 0) return;
    const froze = active.filter(([child]) => {
      const held = clamped.get(child);
      return (
        held !== undefined &&
        (change > 0
          ? held > line.flexExtent.get(child)!
          : change < 0
            ? held < line.flexExtent.get(child)!
            : true)
      );
    });
    for (const [child, flexible] of froze) {
      const held = clamped.get(child)!;
      pot -= held - basisOf(line, child, flexible);
      line.flexExtent.set(child, held);
    }
    active = active.filter((item) => !froze.includes(item));
    const activeFlex = active.reduce((n, [, flexible]) => n + flexible.getFlex(), 0);
    for (const [child, flexible] of active) {
      line.flexExtent.set(child, extentAt(child, flexible, Math.max(0, pot), activeFlex));
    }
  }
}

/**
 * Step 6: measure the flex children at their extent, so a tall or wrapping flex cell counts toward the
 * line's cross extent before anything is placed.
 */
function measureFlex(line: FlexLine, cross: CrossAlign): void {
  for (const [child, mainExtent] of line.flexExtent) {
    // A pure `flexBasis` slot (`flex: 0`) has no share but still has a size across the line.
    const crossMax =
      (alignSelfOf(child) ?? cross) === "stretch"
        ? line.crossAvail
        : ownCross(line, child, mainExtent);
    const size = measureInto(
      line,
      child,
      line.axis.flexConstraints(mainExtent, crossMax, line.percentBase),
    );
    line.crossUsed = Math.max(line.crossUsed, line.axis.crossOf(size));
  }
}

/**
 * Across the line, a flex child that is not stretched takes what its content needs and is aligned like
 * any other item. Its content is measured against the line's cross bound - an unbounded one would stop a
 * text in a Column from wrapping.
 */
function ownCross(line: FlexLine, child: PDFElement, mainExtent: number): number {
  const flexible = flexibleOf(child)!;
  const content = flexible.layoutChildren()[0];
  if (!content) return 0;
  // In the context it is laid out in: a wrapper on the way to the `Expanded` may hand one down.
  let ctx = line.ctx;
  for (let el = child; el !== flexible; el = el.proxied()!) ctx = el.proxiedContext(ctx);
  const constraints = line.axis.flexConstraints(mainExtent, line.crossAvail, line.percentBase);
  return line.axis.crossOf(content.measure(constraints, ctx));
}

/**
 * Step 7: place each child at the running main position, offset across by its alignment. This is the
 * ONE layout a child gets. Measuring, it only sizes - and reuses a size already measured under the same
 * constraints, or the measuring itself would double at every level.
 *
 * `stretch` caps a child's cross to `crossExtent`, not `crossAvail`, so siblings end up equal across the
 * axis. A child may override the container with its own `alignSelf` (CSS).
 */
function placeLine(
  line: FlexLine,
  cross: CrossAlign,
  crossExtent: number,
  crossOrigin: number,
  spacing: { leading: number; between: number },
  mode: FlexMode,
): { mainUsed: number; crossUsed: number } {
  const { axis, ctx } = line;
  const place = (child: PDFElement, constraints: BoxConstraints, offset: Offset): Size => {
    if (mode === "layout") return child.calculateLayout(constraints, offset, ctx);
    const known = line.under.get(child);
    return known && sameConstraints(known, constraints)
      ? line.sizes.get(child)!
      : child.measure(constraints, ctx);
  };
  const last = line.children.length - 1;
  let mainPos = spacing.leading;
  let placedCross = 0;
  line.children.forEach((child, index) => {
    let mainExtent: number;
    const flexible = flexibleOf(child);
    // A region-sized child (a Flow) takes the height the Row was given, never one its siblings make.
    const regionSized = axis.mainHorizontal && child.needsRegion();
    if (flexible) {
      mainExtent = line.flexExtent.get(child)!;
      const align = alignSelfOf(child) ?? cross;
      // Stretched, it is capped at the line; otherwise it may take what the line offers, and is
      // aligned by what it takes.
      const cap = align === "stretch" && !regionSized ? crossExtent : line.crossAvail;
      const own = align === "stretch" || regionSized ? cap : ownCross(line, child, mainExtent);
      const size = place(
        child,
        axis.flexConstraints(mainExtent, cap, line.percentBase),
        axis.offsetAt(mainPos, crossOrigin + crossOffset(align, crossExtent, own)),
      );
      placedCross = Math.max(placedCross, axis.crossOf(size));
    } else {
      const align = alignSelfOf(child) ?? cross;
      const childCross = axis.crossOf(line.sizes.get(child)!);
      const size = place(
        child,
        constraintsFor(
          line,
          child,
          align === "stretch" && !regionSized ? crossExtent : line.crossAvail,
        ),
        axis.offsetAt(mainPos, crossOrigin + crossOffset(align, crossExtent, childCross)),
      );
      mainExtent = axis.mainOf(size);
      placedCross = Math.max(placedCross, axis.crossOf(size));
    }
    mainPos += mainExtent;
    if (index < last) mainPos += spacing.between;
  });
  return { mainUsed: mainPos, crossUsed: placedCross };
}

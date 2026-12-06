import { LayoutContext, PDFElement } from "../elements/pdf-element.ts";
import { BoxConstraints } from "./box-constraints.ts";
import { diagnose, elementName, pageOf } from "../common/diagnostics.ts";

/**
 * The result of splitting an element against a fragmentation region (a page, later a
 * column). `fitted` is the part that fits in the region; `remainder` describes what did
 * not and is re-fragmented in the NEXT region. Either side may be null:
 * `fitted === null` means nothing fit, `remainder === null` means the element is done.
 *
 * Both sides are plain `PDFElement`s - the remainder is a normal element describing the
 * rest, so no information flows back UP after a break. This one-way flow is what keeps
 * fragmentation terminating (no overflow-cascade fixpoint).
 */
export type ForcedBreak = boolean | "column";

export interface FragmentResult {
  fitted: PDFElement | null;
  remainder: PDFElement | null;
  /** The split ended at a FORCED break, not because the region filled up: `true` for a page break (the
   *  remainder starts a fresh page), `"column"` for a `ColumnBreak` in a Flow's Region (it starts the
   *  next Region; the Flow consumes it). An enclosing flow stops packing too - so this bubbles up
   *  through nested `fragment()` calls. Absent/false for an ordinary height-driven break. */
  forceBreak?: ForcedBreak;
}

/**
 * An element that knows how to split itself across regions. Width is already finalized
 * by the measure step (width-stable); `fragment` only splits height, packing into
 * `maxHeight`.
 */
export interface Fragmentable {
  fragment(maxHeight: number, width: number, ctx: LayoutContext): FragmentResult;
}

export function isFragmentable(element: PDFElement): element is PDFElement & Fragmentable {
  if (
    !("fragment" in element) ||
    typeof (element as PDFElement & { fragment: unknown }).fragment !== "function"
  ) {
    return false;
  }
  // An element may veto splitting at runtime via canFragment() - a transparent StructGroup only fragments
  // when its wrapped child does, so a non-splittable wrapped child (e.g. a table row) is moved whole to the
  // next page instead of being clipped at the boundary. Elements without canFragment() are always splittable.
  const canFragment = (element as PDFElement & { canFragment?: () => boolean }).canFragment;
  return typeof canFragment !== "function" || canFragment.call(element);
}

/**
 * What to do when an element is taller than the whole page region and cannot be broken. We always
 * still place it (clipped) so pagination terminates - this only controls how loud we are about it:
 * `"error"` throws (the default; an unbreakable overflow is almost always a layout bug), `"warn"`
 * logs and clips, `"ignore"` clips silently.
 */
export type OverflowPolicy = "error" | "warn" | "ignore";

/**
 * The context for content inset by `chrome` on every page (a border, padding, a repeated header): a
 * fresh page gives it that much less room. Every element that shrinks the region for its children
 * hands this down with it.
 */
export function insetContext(ctx: LayoutContext, chrome: number): LayoutContext {
  if (ctx.pageBodyHeight === undefined || chrome === 0) return ctx;
  return { ...ctx, pageBodyHeight: ctx.pageBodyHeight - chrome };
}

export function reportOverflow(
  child: PDFElement,
  childHeight: number,
  maxHeight: number,
  ctx: LayoutContext,
): void {
  const name = elementName(child);
  reportClipped(
    child,
    `${name} is ${Math.round(childHeight)}pt tall but the page region is only ` +
      `${Math.round(maxHeight)}pt and it cannot be broken - reduce its size, give it a bounded ` +
      `height, or let it split across pages.`,
    ctx,
  );
}

/** Content cut off at the bottom, under the author's `onOverflow` policy. */
export function reportClipped(about: PDFElement, detail: string, ctx: LayoutContext): void {
  const policy = ctx.onOverflow ?? "ignore";
  if (policy === "error") throw new Error(`Layout overflow: ${detail}`);
  diagnose(ctx.diagnostics, {
    code: "overflow-clipped",
    severity: "warning",
    message: `Layout overflow (clipped): ${detail}`,
    about,
    page: pageOf(ctx),
    // `ignore` means "no console" - an `onDiagnostic` handler still hears of it.
    fallback: policy === "ignore" ? "silent" : "warn",
  });
}

/**
 * The split of a `"slice"` box: open at the bottom, so its piece holds what fits down to the cut - unless
 * then nothing is left over, and the box ends here in its own bottom edge (`split(false)`). The open try
 * comes first and, when the box splits, is the only one. When it held everything and that also fits
 * with the edge (`fitsClosed`), it is already the closed split: one try, so nested boxes never multiply
 * the work.
 */
export function splitSliced<T extends { remainder: unknown }>(
  split: (bottomOpen: boolean) => T,
  fitsClosed: (open: T) => boolean,
): T {
  const open = split(true);
  return hasRest(open) || fitsClosed(open) ? open : split(false);
}

const hasRest = (r: { remainder: unknown }) =>
  Array.isArray(r.remainder) ? r.remainder.length > 0 : r.remainder !== null;

/**
 * True if packing `children` will hit a forced cut INSIDE them: a child that IS a break, contains one
 * deeper in its subtree, or asks to break before/after itself. A flow container reports this from
 * `hasForcedBreak` so its parent fragments it (runs `packChildren`) instead of placing it whole and
 * swallowing the cut. A break before the FIRST child is not inside: the stack takes it as its own
 * (`breaksBefore`), so it moves whole - which is what a `keepTogether` around it relies on.
 */
export function childrenForceBreak(
  children: PDFElement[],
  width: number,
  ctx: LayoutContext,
): boolean {
  return children.some(
    (child, i) =>
      child.hasForcedBreak(width, ctx) ||
      (i > 0 && child.breaksBefore(width, ctx)) ||
      child.breaksAfter(width, ctx),
  );
}

/** The packer kept every child as it was - none came back as a piece of itself (a sized Flow). */
export function packedUnchanged(children: PDFElement[], fitted: PDFElement[]): boolean {
  return fitted.length === children.length && fitted.every((child, i) => child === children[i]);
}

/**
 * Packs a vertical stack of children into `maxHeight`, in order. Children are measured
 * against `width` (unbounded height) and added until one would overflow; that straddling
 * child is itself fragmented if it can be, otherwise placed/deferred whole. Everything
 * after the break spills. Progress is guaranteed: if nothing fit, the straddling child is
 * forced on (it overflows) so the next region always advances.
 *
 * `gap` is the spacing the parent inserts BETWEEN children (a `Column` gap) - it must be
 * counted here, otherwise the packed fragment renders taller than `maxHeight` (the gaps
 * are added back at render time) and overflows the region.
 *
 * Shared by every element that lays out a vertical stack and can split it across regions
 * (Container, and the decorated boxes Padding/Rectangle).
 */
export function packChildren(
  children: PDFElement[],
  maxHeight: number,
  width: number,
  ctx: LayoutContext,
  gap: number = 0,
): { fitted: PDFElement[]; remainder: PDFElement[]; forceBreak: ForcedBreak } {
  const fitted: PDFElement[] = [];
  const remainder: PDFElement[] = [];
  let usedHeight = 0;

  // Everything from index `from` onward spills to the next region; `broke` says whether the cut was
  // a FORCED page break (so an enclosing flow stops too) rather than the region filling up.
  const spill = (from: number, broke: ForcedBreak) => {
    for (let j = from; j < children.length; j++) remainder.push(children[j]);
    return { fitted, remainder, forceBreak: broke };
  };

  for (let i = 0; i < children.length; i++) {
    const child = children[i];

    // A forced break: consume the marker (it draws nothing) and send everything after it to a fresh
    // page, regardless of how much room is left.
    if (child.isPageBreak(width, ctx)) return spill(i + 1, true);
    // A column break cuts a Flow's Region; anywhere else it is placed like any content, draws nothing,
    // and warns.
    if (ctx.inFlowRegion && child.isColumnBreak(width, ctx)) return spill(i + 1, "column");

    // break-before: this child wants a fresh page. Honour it only if something is already on this region
    // (CSS ignores break-before at the top of a page); that guard also prevents an empty page + a loop.
    if (child.breaksBefore(width, ctx) && fitted.length > 0) return spill(i, true);

    const childHeight = child.measure(BoxConstraints.loose(width, Infinity), ctx).height;

    // A gap precedes every child except the first one placed in this region.
    const lead = fitted.length > 0 ? gap : 0;

    // Place whole only if it fits AND holds no forced break: a child that fits by height but contains
    // a `PageBreak` (or a break-before/after) in its subtree must still be fragmented, or the break
    // would be swallowed. A region-sized child (a Flow) has no height of its own to fit by.
    if (
      usedHeight + lead + childHeight <= maxHeight &&
      !child.hasForcedBreak(width, ctx) &&
      !child.needsRegion()
    ) {
      fitted.push(child);
      usedHeight += lead + childHeight;
      // break-after: everything after this child starts a fresh page.
      if (child.breaksAfter(width, ctx)) return spill(i + 1, true);
      continue;
    }

    // `child` straddles the boundary, or carries a forced break. Split it; otherwise place/defer whole.
    const remaining = maxHeight - usedHeight - lead;
    let placedPart = false;
    let childBroke: ForcedBreak = false;
    const below = ctx.belowContent || fitted.length > 0;
    if (isFragmentable(child)) {
      const childCtx = below && !ctx.belowContent ? { ...ctx, belowContent: true } : ctx;
      const split = child.fragment(Math.max(0, remaining), width, childCtx);
      childBroke = split.forceBreak ?? false;
      if (split.fitted) {
        fitted.push(split.fitted);
        // The child fully fit and triggered no cut: it only reached this path because its subtree
        // FLAGGED a possible break (hasForcedBreak) that turned out to be a no-op here - e.g. a
        // break-before at the top of the region, which CSS ignores. Keep packing the siblings after
        // it instead of spilling them, so break-before does not accidentally push later content away.
        if (!split.remainder && !childBroke) {
          // A region-sized child comes back as a different, sized piece: count what it holds.
          const placed =
            split.fitted === child
              ? childHeight
              : split.fitted.measure(BoxConstraints.loose(width, Infinity), ctx).height;
          usedHeight += lead + placed;
          continue;
        }
        if (split.remainder) remainder.push(split.remainder);
        placedPart = true;
      }
    }
    if (!placedPart) {
      if (!below && !childBroke) {
        // Taller than a whole fresh page and unsplittable: force it on (it overflows and is clipped)
        // so the next region still advances - and surface it per the overflow policy. Below other
        // content it simply waits for the next page.
        reportOverflow(child, childHeight, maxHeight, ctx);
        fitted.push(child);
      } else {
        remainder.push(child);
      }
    }

    return spill(i + 1, childBroke);
  }

  return { fitted, remainder, forceBreak: false };
}

/**
 * The size constraints handed DOWN the tree during layout (Flutter's BoxConstraints
 * model). Pure geometry: a min/max range per axis, no position. An element receives a
 * `BoxConstraints`, chooses a `Size` within it, and returns that size UP.
 *
 * `Infinity` means "unbounded" on that side - the element may be as large as it wants
 * and should size to its own content (e.g. text height, a shrink-wrapping padding).
 * A *tight* axis (`min === max`) forces an exact size; a *loose* axis (`min === 0`)
 * lets the element pick anything up to `max`.
 *
 * This is the contract the future fragmentation pass (roadmap Phase 5) reads: a page's
 * remaining vertical space becomes a `maxHeight`, and "does this fit?" is a constraint
 * check, not a special case.
 */
export class BoxConstraints {
  constructor(
    public readonly minWidth: number = 0,
    public readonly maxWidth: number = Infinity,
    public readonly minHeight: number = 0,
    public readonly maxHeight: number = Infinity,
    /** What a `%` resolves against when it is not the max: a flex line hands a child a tight extent
     *  it chose with the child's `%` bounds already resolved against the line, and they must resolve
     *  against the line again, not against that extent. Not passed on to grandchildren. */
    public readonly percentWidth?: number,
    public readonly percentHeight?: number,
  ) {}

  /** Forces an exact size: the element has no choice but `width` x `height`. */
  static tight(width: number, height: number): BoxConstraints {
    return new BoxConstraints(width, width, height, height);
  }

  /** Tight only on the axes given; the others stay unbounded (0..Infinity). */
  static tightFor({ width, height }: { width?: number; height?: number }): BoxConstraints {
    return new BoxConstraints(width ?? 0, width ?? Infinity, height ?? 0, height ?? Infinity);
  }

  /** Caps each axis at `max` but allows anything down to zero (shrink-wrap). */
  static loose(maxWidth: number, maxHeight: number): BoxConstraints {
    return new BoxConstraints(0, maxWidth, 0, maxHeight);
  }

  get hasBoundedWidth(): boolean {
    return this.maxWidth !== Infinity;
  }

  get hasBoundedHeight(): boolean {
    return this.maxHeight !== Infinity;
  }

  get isTight(): boolean {
    return this.minWidth === this.maxWidth && this.minHeight === this.maxHeight;
  }

  /** Clamps a desired width into [minWidth, maxWidth]. */
  constrainWidth(width: number = Infinity): number {
    return Math.max(this.minWidth, Math.min(width, this.maxWidth));
  }

  /** Clamps a desired height into [minHeight, maxHeight]. */
  constrainHeight(height: number = Infinity): number {
    return Math.max(this.minHeight, Math.min(height, this.maxHeight));
  }

  /** Clamps a desired size into this box on both axes. */
  constrain(size: Size): Size {
    return {
      width: this.constrainWidth(size.width),
      height: this.constrainHeight(size.height),
    };
  }

  /**
   * Shrinks the box by `horizontal`/`vertical` on both bounds (never below zero) -
   * what a padding/border element hands its child after reserving its own insets.
   */
  deflate(horizontal: number, vertical: number): BoxConstraints {
    return new BoxConstraints(
      Math.max(0, this.minWidth - horizontal),
      Math.max(0, this.maxWidth - horizontal),
      Math.max(0, this.minHeight - vertical),
      Math.max(0, this.maxHeight - vertical),
    );
  }

  /**
   * Tightens this box by an element's own `min`/`max` on either axis. A max never widens the offered
   * room, and a min may push past it - `minHeight: 500` in a 300pt region means 500, and pagination
   * deals with the overflow, the same answer CSS gives.
   */
  narrow(
    minWidth?: number,
    maxWidth?: number,
    minHeight?: number,
    maxHeight?: number,
  ): BoxConstraints {
    const lo = (own: number | undefined, current: number) => Math.max(current, own ?? 0);
    const hi = (own: number | undefined, current: number) =>
      own === undefined ? current : Math.min(current, own);
    return new BoxConstraints(
      lo(minWidth, this.minWidth),
      Math.max(hi(maxWidth, this.maxWidth), lo(minWidth, this.minWidth)),
      lo(minHeight, this.minHeight),
      Math.max(hi(maxHeight, this.maxHeight), lo(minHeight, this.minHeight)),
    );
  }

  /** Returns the constraints clamped to lie within `parent` (Flutter's enforce). */
  enforce(parent: BoxConstraints): BoxConstraints {
    return new BoxConstraints(
      Math.max(parent.minWidth, Math.min(this.minWidth, parent.maxWidth)),
      Math.max(parent.minWidth, Math.min(this.maxWidth, parent.maxWidth)),
      Math.max(parent.minHeight, Math.min(this.minHeight, parent.maxHeight)),
      Math.max(parent.minHeight, Math.min(this.maxHeight, parent.maxHeight)),
    );
  }
}

/**
 * Resolves a sized element's extent on one axis (relative sizing). An explicit point size (`fixed`)
 * always wins; otherwise a `factor` (0..1) of the offered extent, but ONLY when that axis is bounded -
 * a fraction of an unbounded axis has no meaning (Flutter's FractionallySizedBox under unbounded
 * constraints). Returns `undefined` to mean "no explicit extent", i.e. fill the box or shrink-wrap.
 * Shared by every sized element so `width: "50%"` behaves identically across Box / Column / Row / Image.
 */
export function resolveExtent(
  fixed: number | undefined,
  factor: number | undefined,
  boundedMax: number,
  hasBounded: boolean,
): number | undefined {
  if (fixed !== undefined) return fixed;
  if (factor !== undefined && hasBounded) return boundedMax * factor;
  return undefined;
}

/** What one axis of a sized element was asked for: a size, plus the bounds it must stay inside. */
export interface ExtentSpec {
  fixed?: number;
  factor?: number;
  min?: number;
  minFactor?: number;
  max?: number;
  maxFactor?: number;
}

/** The sizing options every sized element accepts. Each `*Factor` is the percentage form of its pair. */
export interface SizingParams {
  width?: number;
  height?: number;
  widthFactor?: number;
  heightFactor?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  minWidthFactor?: number;
  maxWidthFactor?: number;
  minHeightFactor?: number;
  maxHeightFactor?: number;
  /** width / height. Derives whichever axis is left open; see `resolveSize`. */
  aspectRatio?: number;
}

/**
 * The width rules of a box, for a piece of it split across pages: it keeps how wide it may be, and
 * its height comes from what it holds on that page (CSS `box-decoration-break: clone`).
 */
export function widthRules(s: SizingParams): SizingParams {
  return {
    width: s.width,
    widthFactor: s.widthFactor,
    minWidth: s.minWidth,
    maxWidth: s.maxWidth,
    minWidthFactor: s.minWidthFactor,
    maxWidthFactor: s.maxWidthFactor,
  };
}

/** Its min and max on one axis, resolved against `base`, when either is a percentage - the bounds a stack
 *  clamps it into, since the child itself is offered no extent to resolve them against. */
export function percentBounds(
  s: SizingParams,
  horizontal: boolean,
  base: number,
): { min: number; max: number } | undefined {
  const spec = extentSpecs(s)[horizontal ? "width" : "height"];
  if (spec.minFactor === undefined && spec.maxFactor === undefined) return undefined;
  const min = resolveExtent(spec.min, spec.minFactor, base, true) ?? 0;
  const max = resolveExtent(spec.max, spec.maxFactor, base, true) ?? Infinity;
  return { min, max };
}

/** Split `SizingParams` into the per-axis form `resolveSize` takes. */
export function extentSpecs(p: SizingParams): { width: ExtentSpec; height: ExtentSpec } {
  return {
    width: {
      fixed: p.width,
      factor: p.widthFactor,
      min: p.minWidth,
      minFactor: p.minWidthFactor,
      max: p.maxWidth,
      maxFactor: p.maxWidthFactor,
    },
    height: {
      fixed: p.height,
      factor: p.heightFactor,
      min: p.minHeight,
      minFactor: p.minHeightFactor,
      max: p.maxHeight,
      maxFactor: p.maxHeightFactor,
    },
  };
}

/**
 * Resolve both axes of a sized element: relative sizing, then `aspectRatio`, then `min`/`max`.
 *
 * The order follows CSS: a ratio fills in the axis you left open, and min/max clamp afterwards - so an
 * explicit bound wins over the ratio, exactly as `min-height` beats `aspect-ratio` in a browser.
 *
 * `min`/`max` also come back as NARROWED constraints, because an axis with no explicit size still has
 * to obey them. `maxWidth` alone means "fill, but no wider than this", and the caller's own fill and
 * shrink-wrap paths get that for free by using the returned constraints instead of the ones passed in.
 * A `width` of `undefined` keeps its usual meaning: fill or shrink-wrap.
 */
export function resolveSize(
  width: ExtentSpec,
  height: ExtentSpec,
  aspectRatio: number | undefined,
  constraints: BoxConstraints,
): { width?: number; height?: number; constraints: BoxConstraints } {
  const wBase = constraints.percentWidth ?? constraints.maxWidth;
  const hBase = constraints.percentHeight ?? constraints.maxHeight;
  const bounds = constraints.narrow(
    resolveExtent(width.min, width.minFactor, wBase, wBase !== Infinity),
    resolveExtent(width.max, width.maxFactor, wBase, wBase !== Infinity),
    resolveExtent(height.min, height.minFactor, hBase, hBase !== Infinity),
    resolveExtent(height.max, height.maxFactor, hBase, hBase !== Infinity),
  );

  // Against the OFFERED box, not the narrowed one: `width: "50%"` with `maxWidth: 100` in a 400pt
  // region is 200 capped to 100, not 50% of 100. The clamp below applies the bound.
  let w = resolveExtent(width.fixed, width.factor, wBase, wBase !== Infinity);
  let h = resolveExtent(height.fixed, height.factor, hBase, hBase !== Infinity);

  if (aspectRatio !== undefined && aspectRatio > 0) {
    if (w !== undefined && h === undefined) h = w / aspectRatio;
    else if (h !== undefined && w === undefined) w = h * aspectRatio;
    else if (w === undefined && h === undefined) {
      // Neither axis pinned: take the offered width and let the ratio give the height (CSS block
      // behaviour). Falls back to the height when only that axis is bounded.
      if (bounds.hasBoundedWidth) {
        w = bounds.maxWidth;
        h = w / aspectRatio;
      } else if (bounds.hasBoundedHeight) {
        h = bounds.maxHeight;
        w = h * aspectRatio;
      }
    }
  }

  return {
    width: w === undefined ? undefined : bounds.constrainWidth(w),
    height: h === undefined ? undefined : bounds.constrainHeight(h),
    constraints: bounds,
  };
}

/**
 * The open axes of a box that has its own size (an image, an SVG), after `resolveSize`: one pinned axis
 * derives the other from the own ratio; none pinned is the own size, scaled down to `bounds` and never
 * up - the cap is what keeps it on the page.
 */
export function sizeAtOwnRatio(
  width: number | undefined,
  height: number | undefined,
  own: { width: number; height: number },
  bounds: BoxConstraints,
): { width?: number; height?: number } {
  const ratio = own.width / own.height;
  if (width === undefined && height === undefined) {
    // The width clamp does the width; a height cap is turned into a width at the ratio.
    width = bounds.constrainWidth(Math.min(own.width, bounds.maxHeight * ratio));
  }
  if (width !== undefined && height === undefined) height = bounds.constrainHeight(width / ratio);
  else if (height !== undefined && width === undefined)
    width = bounds.constrainWidth(height * ratio);
  return { width, height };
}

/** The size an element resolves to and returns UP the tree. */
export interface Size {
  width: number;
  height: number;
}

/** The absolute top-left position a parent assigns to a child (threaded DOWN). */
export interface Offset {
  x: number;
  y: number;
}

/**
 * An element that cannot be laid out at all in the space it was given (a template whose Regions are
 * left no room). A parent trying sizes out may catch it as "not this size"; at the real size it is the
 * author's error.
 */
export class NoRoomError extends Error {}

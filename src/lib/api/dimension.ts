import type { CornerSpec, RadiusLength, RadiusSpec } from "../common/radius.ts";
import type { CrossAlign } from "../layout/alignment.ts";

/**
 * Size input for a Box's `width` / `height` (relative sizing). Either a number of PDF points (a
 * fixed size) or a percentage string like `"50%"` - a fraction of the space the parent offers on
 * that axis. Every form normalizes to a `Dimension` via `toDimension`, so the engine only ever sees
 * points and factors, never a string. A percentage resolves against the parent's offered extent, so
 * it only has meaning inside a bounded region (a fraction of an unbounded axis is a no-op).
 */
export type SizeInput = number | `${number}%`;

/** A resolved `SizeInput`: exactly one of an absolute point size or a 0..1 fraction of the parent. */
export interface Dimension {
  /** Absolute size in PDF points. */
  points?: number;
  /** Fraction of the parent's offered extent on this axis; a `"50%"` input is `0.5`. */
  factor?: number;
}

const PERCENT = /^(\d+(?:\.\d+)?)%$/; // no leading "-": a size cannot be negative

/**
 * Normalizes a `SizeInput` to a `Dimension` (a point size or a fraction). Rejects negatives at this
 * boundary so `resolveExtent` and the layout never see a negative size.
 */
export function toDimension(value: SizeInput): Dimension {
  if (typeof value === "number") {
    if (value < 0) throw new Error(`Invalid size ${value}: a size cannot be negative.`);
    return { points: value };
  }
  const m = PERCENT.exec(value.trim());
  if (m) return { factor: parseFloat(m[1]) / 100 };
  throw new Error(`Invalid size "${value}": use a number of points or a percentage like "50%".`);
}

/** The bound and ratio options every sized factory accepts, in the public `SizeInput` form. */
export interface BoundsInput {
  /**
   * This element's own cross-axis alignment inside its Column / Row (CSS `align-self`), overriding the
   * container's `align`. On a `Spacer` / `Expanded` it is a no-op - a flex child fills the main axis and
   * has no natural cross size to align.
   */
  alignSelf?: CrossAlign;
  /**
   * Where this child sits among its siblings (CSS `order`), lowest first, source order deciding ties.
   * It moves the child in the LAYOUT only - the element tree is untouched, so a tagged PDF still
   * exposes the source reading order. Default 0.
   */
  order?: number;
  /**
   * How willingly this child gives up main-axis space when the line overflows (CSS `flex-shrink`),
   * weighted by its own size. Default 1, as in CSS: an overflowing line pulls its children back inside
   * instead of letting them run past the edge. Set `0` to keep a child at its natural size and let it
   * overflow. A child is never squeezed below what it can hold - a text stops at its longest word.
   */
  flexShrink?: number;
  minWidth?: SizeInput;
  maxWidth?: SizeInput;
  minHeight?: SizeInput;
  maxHeight?: SizeInput;
  /**
   * width / height (CSS `aspect-ratio`). Fills in whichever axis you leave open, and sizes the box
   * from the offered width when you leave both open. An explicit `min`/`max` still wins over it.
   */
  aspectRatio?: number;
}

/** Split `BoundsInput` into the points-and-factors form the elements take. */
export function toBounds(o: BoundsInput) {
  const d = (v: SizeInput | undefined) => (v !== undefined ? toDimension(v) : undefined);
  const [minW, maxW, minH, maxH] = [d(o.minWidth), d(o.maxWidth), d(o.minHeight), d(o.maxHeight)];
  if (o.aspectRatio !== undefined && !(o.aspectRatio > 0)) {
    throw new Error(
      `Invalid aspectRatio ${o.aspectRatio}: it is width / height and must be above 0.`,
    );
  }
  return {
    minWidth: minW?.points,
    maxWidth: maxW?.points,
    minHeight: minH?.points,
    maxHeight: maxH?.points,
    minWidthFactor: minW?.factor,
    maxWidthFactor: maxW?.factor,
    minHeightFactor: minH?.factor,
    maxHeightFactor: maxH?.factor,
    aspectRatio: o.aspectRatio,
  };
}

/** One radius length: points, or a percentage of the box side it runs along (`"50%"`). */
export type RadiusLengthInput = number | `${number}%`;

/** One corner: circular, or elliptical as `[horizontal, vertical]` (CSS `30px / 10px`). */
export type CornerInput = RadiusLengthInput | [RadiusLengthInput, RadiusLengthInput];

/**
 * Corner radius input. A single value rounds all four corners; the object names them; the tuple is
 * CSS order - `[topLeft, topRight, bottomRight, bottomLeft]`, clockwise from the top left. A
 * percentage resolves against the box's width horizontally and its height vertically, as in CSS:
 * `"50%"` makes a square a circle and a rectangle an ellipse.
 */
export type RadiusInput =
  | RadiusLengthInput
  | {
      topLeft?: CornerInput;
      topRight?: CornerInput;
      bottomRight?: CornerInput;
      bottomLeft?: CornerInput;
    }
  | [CornerInput, CornerInput, CornerInput, CornerInput];

function radiusLength(l: RadiusLengthInput): RadiusLength {
  if (typeof l === "number") return l;
  const m = typeof l === "string" ? PERCENT.exec(l.trim()) : null;
  if (m) return { factor: parseFloat(m[1]) / 100 };
  throw new Error(
    `Invalid radius ${JSON.stringify(l)}: use a number of points or a percentage like "50%".`,
  );
}

function corner(c: CornerInput | undefined): CornerSpec | undefined {
  if (c === undefined || typeof c === "number") return c;
  if (!Array.isArray(c)) return radiusLength(c);
  if (c.length !== 2) {
    throw new Error(
      `Invalid corner radius ${JSON.stringify(c)}: an elliptical corner is [horizontal, vertical].`,
    );
  }
  return { x: radiusLength(c[0]), y: radiusLength(c[1]) };
}

/** Normalizes a `RadiusInput` to the engine's short corner names, in points and fractions. */
export function toRadius(r: RadiusInput): RadiusSpec {
  if (typeof r === "number") return r;
  if (typeof r === "string") {
    const all = corner(r);
    return { tl: all, tr: all, br: all, bl: all };
  }
  if (Array.isArray(r)) {
    if (r.length !== 4) {
      throw new Error(
        `Invalid radius ${JSON.stringify(r)}: the list is [topLeft, topRight, bottomRight, bottomLeft]; ` +
          `an elliptical corner is [horizontal, vertical] inside it.`,
      );
    }
    return { tl: corner(r[0]), tr: corner(r[1]), br: corner(r[2]), bl: corner(r[3]) };
  }
  return {
    tl: corner(r.topLeft),
    tr: corner(r.topRight),
    br: corner(r.bottomRight),
    bl: corner(r.bottomLeft),
  };
}

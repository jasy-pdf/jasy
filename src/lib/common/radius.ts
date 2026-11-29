import type { CornerRadius, Radii } from "../ir/display-list.ts";

/**
 * Corner radii as an element holds them: in points, or as a fraction of the box (CSS `50%`), which is
 * known only once the box is laid out. The renderer resolves them against the box it draws; the IR
 * sees points only.
 */

/** A radius along one axis: points, or a fraction of the box side it runs along. */
export type RadiusLength = number | { factor: number };

/** One corner: circular (one length), or elliptical (`x` along the horizontal edges, `y` the vertical). */
export type CornerSpec = RadiusLength | { x: RadiusLength; y: RadiusLength };

export interface CornerSpecs {
  tl?: CornerSpec;
  tr?: CornerSpec;
  br?: CornerSpec;
  bl?: CornerSpec;
}

export type RadiusSpec = number | CornerSpecs;

const length = (l: RadiusLength, side: number) => (typeof l === "number" ? l : l.factor * side);

function corner(c: CornerSpec | undefined, w: number, h: number): CornerRadius | undefined {
  if (c === undefined || typeof c === "number") return c;
  if ("factor" in c) return { x: c.factor * w, y: c.factor * h };
  return { x: length(c.x, w), y: length(c.y, h) };
}

/**
 * The radii in points for a w x h box. A percentage resolves against the WIDTH horizontally and the
 * HEIGHT vertically, as in CSS - so `50%` is a circle on a square and an ellipse on a rectangle.
 */
export function resolveRadius(spec: RadiusSpec, w: number, h: number): number | Radii {
  if (typeof spec === "number") return spec;
  return {
    tl: corner(spec.tl, w, h),
    tr: corner(spec.tr, w, h),
    br: corner(spec.br, w, h),
    bl: corner(spec.bl, w, h),
  };
}

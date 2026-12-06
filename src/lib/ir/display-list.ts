import type { ImageColor, Orientation } from "../common/image-facts.ts";
import { Color } from "../common/color.ts";
import { FontStyle } from "../common/font-style.ts";
import type { FormFieldSpec, FieldStyle } from "../forms/field.ts";

/**
 * Display list - the seam between layout and the PDF backend.
 *
 * Everything above this line (components, layout) produces an `IRNode[]`; the PDF
 * backend below consumes ONLY `IRNode`s and never sees a component. The primitives
 * are intentionally "dumb": absolute geometry + semantic style, with no PDF
 * operators, no font indices, and no object numbers - those are the backend's job.
 *
 * Coordinates are in PDF points (1/72") with the engine's top-left origin. The Y-flip to PDF's
 * bottom-left happens once per page, at this seam (`PdfBackend.flipY`).
 */

/**
 * Structure tag for accessible (PDF/UA) tagging. `role` is the PDF structure type the content maps to
 * (`P`, `H1`..`H6`, `Figure`, `TD`, …); `key` groups the IR nodes of one logical element (e.g. every line
 * of a paragraph) into a single structure element; `alt` is the alternate text for a figure. A drawable
 * node WITHOUT a tag is emitted as an Artifact (decoration, skipped by screen readers).
 */
export interface StructTag {
  role: string; // the PDF structure type for the BDC marked-content (P, H1, Figure, …)
  key: number; // the StructElem this content belongs to (registered via StructTree.openElement)
}

/**
 * A single positioned run of text in one font / size / color. Line wrapping has
 * already happened upstream: the producer emits one `TextRun` per laid-out line or
 * per styled segment within a line.
 */
export interface TextRun {
  type: "text";
  x: number;
  y: number;
  text: string; // raw text; the backend handles PDF string escaping + encoding
  /** The glyphs to draw, when the run was SHAPED. The backend emits these instead of encoding `text`,
   *  which stays logical for `ToUnicode` and the accessible tree. */
  glyphs?: number[];
  /** What `text` stands for, aligned with it code point by code point, where the two differ: a bracket
   *  drawn mirrored in right-to-left text reads as the one the author wrote. Absent = it reads as drawn. */
  readsAs?: string;
  fontFamily: string;
  fontStyle: FontStyle;
  fontSize: number;
  color: Color;
  letterSpacing?: number; // extra advance after every glyph, in points (Tc); absent/0 = none
  tag?: StructTag; // accessible tagging; absent = Artifact
}

/** An axis-aligned rectangle. An absent `fill` or `stroke` means that part is not drawn. */
/**
 * Corner radii in points (CSS `border-radius`). Any corner left out falls back to 0. A corner is a
 * circle (one number) or an ellipse (`x` along the horizontal edges, `y` along the vertical ones). A
 * single number everywhere is the common case and stays a plain `number` on the nodes, so nothing
 * changed for a document that never asks for different corners.
 */
export type CornerRadius = number | { x: number; y: number };

export interface Radii {
  tl?: CornerRadius;
  tr?: CornerRadius;
  br?: CornerRadius;
  bl?: CornerRadius;
}

/** A corner's two radii as given, a negative one read as 0. */
function given(corner: CornerRadius | undefined): { x: number; y: number } {
  const c = typeof corner === "object" ? corner : { x: corner ?? 0, y: corner ?? 0 };
  return { x: Math.max(0, c.x), y: Math.max(0, c.y) };
}

/** A corner's two radii as drawn; a corner with either one at 0 is square, as in CSS. */
function axes(corner: CornerRadius | undefined): { x: number; y: number } {
  const c = given(corner);
  return c.x > 0 && c.y > 0 ? c : { x: 0, y: 0 };
}

/** True when any corner asks for a radius - the gate between a plain rect and a curved path. */
export function isRounded(radius: number | Radii | undefined): boolean {
  if (radius === undefined) return false;
  if (typeof radius === "number") return radius > 0;
  return [radius.tl, radius.tr, radius.br, radius.bl].some((c) => axes(c).x > 0);
}

/**
 * Clamp the four corners into a w x h box: radii sharing an edge are scaled down together when they
 * would overlap - the CSS rule (css-backgrounds-3, corner overlap), and what keeps the path from
 * folding back on itself. The horizontal radii are held to the width, the vertical ones to the height,
 * and ONE factor scales them all, so every corner keeps its shape. A single corner is NOT capped at
 * half the box: on a 200x40 box a lone 30pt corner stays 30, as in CSS; equal corners still end at
 * half the short side.
 */
export function clampRadii(
  radius: number | Radii,
  w: number,
  h: number,
): Record<"tl" | "tr" | "br" | "bl", { x: number; y: number }> {
  const all =
    typeof radius === "number" ? { tl: radius, tr: radius, br: radius, bl: radius } : radius;
  // The overlap counts every radius as given - a corner that is drawn square because its other axis
  // is 0 still takes its share of the edge (CSS, and Chrome); it collapses only after the scaling.
  const r = { tl: given(all.tl), tr: given(all.tr), br: given(all.br), bl: given(all.bl) };
  // An edge whose two corners are both 0 constrains NOTHING - it must not contribute a ratio of 0,
  // which would scale every other corner away with it.
  const ratio = (extent: number, a: number, b: number) => (a + b > 0 ? extent / (a + b) : Infinity);
  const scale = Math.min(
    1,
    ratio(w, r.tl.x, r.tr.x),
    ratio(w, r.bl.x, r.br.x),
    ratio(h, r.tl.y, r.bl.y),
    ratio(h, r.tr.y, r.br.y),
  );
  const scaled = (c: { x: number; y: number }) =>
    axes(scale >= 1 ? c : { x: c.x * scale, y: c.y * scale });
  return { tl: scaled(r.tl), tr: scaled(r.tr), br: scaled(r.br), bl: scaled(r.bl) };
}

export interface Rect {
  type: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
  /** Solid color, or a gradient whose anchor points are in absolute page coordinates. */
  fill?: Color | Gradient;
  stroke?: Color;
  strokeWidth: number;
  /** Corner radius in points - one number for all four, or per corner. Absent/0 = sharp (plain `re`). */
  radius?: number | Radii;
  tag?: StructTag; // accessible tagging; absent = Artifact
}

/** A straight line segment between two points. */
export interface Line {
  type: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: Color;
  strokeWidth: number;
  tag?: StructTag; // accessible tagging; absent = Artifact
}

/** A raster image, already resolved to bytes by the producer (no `CustomImage` here). */
export interface Image {
  type: "image";
  x: number; // placement origin
  y: number;
  width: number; // placement size (the drawing scale, after fit)
  height: number;
  intrinsicWidth: number; // source pixel width, for the XObject /Width
  intrinsicHeight: number; // source pixel height, for the XObject /Height
  data: string; // binary string of the encoded image bytes
  imageType: string; // PDF filter name, e.g. "DCTDecode" (JPEG) or "FlateDecode" (PNG)
  /** Flate-compressed DeviceGray alpha channel for a transparent PNG, embedded as the XObject's /SMask. */
  smask?: string;
  /** What the samples mean (a JPEG keeps the space it was saved in); absent = RGB. */
  color?: ImageColor;
  /** How the stored pixels turn upright inside the placement box (EXIF); absent = as stored. */
  orientation?: Orientation;
  /** cover/contain fits clip the placement to the element's original frame. */
  clip?: { x: number; y: number; width: number; height: number };
  /** Corner radius in points for the image box - one number or per corner; absent/0 = sharp. */
  radius?: number | Radii;
  tag?: StructTag; // accessible tagging (a Figure needs `alt`); absent = Artifact
}

/**
 * Pushes a clipping region (a rectangle, rounded when `radius` is set). Everything between this and
 * the matching `ClipPop` is clipped to it - what a Box with `overflow: "hidden"` wraps its children
 * in, so a `Positioned` child gets cropped at the box edge instead of spilling over.
 */
export interface ClipPush {
  type: "clip-push";
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number | Radii;
}

/** Closes the most recent `ClipPush` (restores the graphics state). */
export interface ClipPop {
  type: "clip-pop";
}

/**
 * A hyperlink over a rectangle. Unlike every other IR node this draws NOTHING into the content stream -
 * it becomes a PDF Link ANNOTATION on the page (`/Annots`), a side channel next to the drawing. Exactly
 * one target is set: `href` is an external URL (a `/URI` action); `dest` is a named destination inside
 * this document (a `/GoTo` action, resolved via the catalog `/Names /Dests` tree - see `Anchor`). The
 * rect is the clickable region in top-left engine coords; the Y-flip converts it to PDF page space.
 * Inside a `TransformPush` the page maps it through the same matrix its content is drawn with.
 */
export interface Link {
  type: "link";
  x: number;
  y: number;
  width: number;
  height: number;
  href?: string;
  dest?: string;
  /** Accessible tagging only: the `/Link` structure element the annotation belongs to, and its text. */
  structKey?: number;
  alt?: string;
}

/**
 * A named destination anchor - a jump TARGET for an internal `Link({ to })`. Like `Link` it draws
 * NOTHING; it registers `name` -> (this page, its top) in the catalog `/Names /Dests` name tree. The box
 * is the target's, `y` its top in top-left engine coords (the Y-flip turns it into the page-space scroll
 * target); the box is there so a rotated target scrolls to the top of what is drawn.
 */
export interface Anchor {
  type: "anchor";
  x: number;
  y: number;
  width: number;
  height: number;
  name: string;
}

/**
 * A document-outline (bookmark) anchor. Like `Link` it draws NOTHING - it becomes an entry in the PDF
 * outline tree (`/Outlines`), a side channel the viewer shows in its bookmark panel. The box is the
 * target's, as on an `Anchor`; `level` (1-based) nests the entry under the nearest preceding entry of a
 * smaller level.
 */
export interface Outline {
  type: "outline";
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  level: number;
}

/**
 * An interactive form field (AcroForm). Like `Link` it draws NOTHING into the content stream - it becomes
 * a Widget ANNOTATION on the page (`/Annots`) and a field in the catalog `/AcroForm`, both built from the
 * shared `FormFieldSpec`. The rect is the field box in top-left engine coords; the Y-flip converts it to
 * page space. See `forms/acroform.ts` for the widget/field assembly.
 */
export interface FormFieldNode {
  type: "formfield";
  x: number;
  y: number;
  width: number;
  height: number;
  field: FormFieldSpec;
  style: FieldStyle;
  /** Accessible tagging only: the `/Form` structure element the widget belongs to. */
  structKey?: number;
  /** The font the field's text inherits; its baked appearance draws in it when it is embedded, and
   *  in the embedded fonts of its fallback stack what it lacks. */
  font?: { family: string; style: FontStyle; fallback?: string[] };
}

/**
 * Pushes an affine transform (a `q` + `cm` in the content stream): everything between this and the
 * matching `TransformPop` is painted through `matrix`. This is what `Rotated` wraps its child's nodes
 * in, so a subtree draws rotated (or scaled/translated) around a pivot without touching its layout.
 *
 * `matrix` is `[a, b, c, d, e, f]` in the engine's TOP-LEFT coordinates - the same space every other IR
 * node uses. The Y-flip at the IR -> backend seam converts it to PDF's bottom-left once per page, so
 * producers stay coordinate-system-blind (they never see a flipped matrix).
 */
export interface TransformPush {
  type: "transform-push";
  matrix: [number, number, number, number, number, number];
}

/** Closes the most recent `TransformPush` (restores the graphics state). */
export interface TransformPop {
  type: "transform-pop";
}

/**
 * One drawing command of a `Path`, in absolute page coordinates. Curves are CUBIC because PDF
 * content streams have no quadratic operator - a producer converts TrueType quads to cubics before
 * emitting. `z` closes the current subpath (a glyph contour).
 */
export type PathCommand =
  | { op: "m"; x: number; y: number }
  | { op: "l"; x: number; y: number }
  | { op: "c"; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: "z" };

/** One color stop of a gradient: a position 0..1 along the axis and its color. */
export interface GradientStop {
  offset: number;
  color: Color;
}

/** An axial (linear) gradient between two points, in absolute page coordinates. */
export interface LinearGradient {
  type: "linear";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  stops: GradientStop[];
  extend: "pad" | "repeat" | "reflect";
  /** An opacity for the whole gradient (0-1), on top of each stop's own alpha. */
  alpha?: number;
}

/** A radial gradient between two circles, in absolute page coordinates. */
export interface RadialGradient {
  type: "radial";
  x0: number;
  y0: number;
  r0: number;
  x1: number;
  y1: number;
  r1: number;
  stops: GradientStop[];
  extend: "pad" | "repeat" | "reflect";
  /** An opacity for the whole gradient (0-1), on top of each stop's own alpha. */
  alpha?: number;
}

export type Gradient = LinearGradient | RadialGradient;

/**
 * How a path's outline is stroked. The names are SVG's, the semantics are the PDF operators they map
 * to (`w`, `J`, `j`, `M`, `d`), and the defaults are SVG's initial values - not PDF's, which differ on
 * the miter limit. Opacity rides on the `Color`, as everywhere else in the IR.
 */
export interface StrokeStyle {
  color: Color;
  width: number;
  /** `J`. Default `butt`. */
  cap?: "butt" | "round" | "square";
  /** `j`. Default `miter`. */
  join?: "miter" | "round" | "bevel";
  /** `M`. Default 4 (SVG); PDF's own default is 10, so we always emit it when a join can miter. */
  miterLimit?: number;
  /** `d`: dash lengths in points, plus the phase to start at. Absent or empty = solid. */
  dash?: number[];
  dashOffset?: number;
}

/**
 * A vector path - one or more subpaths that share one fill and/or one stroke. `fill` uses the nonzero
 * winding rule unless `fillRule` says otherwise, so a glyph's inner contour cuts a hole by default.
 * A color glyph's layer is one `Path` filled with a solid `Color` (COLR v0) or a `Gradient` (v1); an
 * SVG shape is one `Path` that may also carry a stroke, or carry ONLY a stroke.
 */
export interface Path {
  type: "path";
  commands: PathCommand[];
  /** Absent = not filled (a stroke-only outline). */
  fill?: Color | Gradient;
  /** `evenodd` maps to the `*` operators; absent = nonzero, which is what glyphs need. */
  fillRule?: "nonzero" | "evenodd";
  stroke?: StrokeStyle;
  /** Accessibility structure tag (absent = drawn as an artifact); color-emoji layers stay untagged. */
  tag?: StructTag;
}

/**
 * Clips to an arbitrary path until the matching `clip-pop` - what SVG's `<clipPath>` needs, and what
 * `ClipPush` cannot express, being a rectangle. The commands are in the same space as a `Path`'s.
 */
export interface ClipPathPush {
  type: "clip-path-push";
  commands: PathCommand[];
  /** `evenodd` maps to `W*`; absent = nonzero. SVG spells this `clip-rule`. */
  fillRule?: "nonzero" | "evenodd";
}

/** The closed set of primitives the PDF backend knows how to draw. */
export type IRNode =
  | TextRun
  | Rect
  | Line
  | Image
  | ClipPush
  | ClipPathPush
  | ClipPop
  | Path
  | Link
  | Outline
  | Anchor
  | FormFieldNode
  | TransformPush
  | TransformPop;

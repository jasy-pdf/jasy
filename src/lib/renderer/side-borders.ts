import type { Color } from "../common/color.ts";
import type { BorderAlign, SideBorders } from "../elements/rectangle-element.ts";
import {
  clampRadii,
  isRounded,
  type Line,
  type Path,
  type PathCommand,
  type Radii,
} from "../ir/display-list.ts";

type Point = { x: number; y: number };

/** A quarter ellipse: its radii and the point at angle t. */
interface Ellipse {
  rx: number;
  ry: number;
  at: (t: number) => Point;
}

/** One corner of the band a border paints, as the outer and inner edge of that band see it. */
interface Corner {
  /** The quarter of the ellipse this corner uses, clockwise (y-down angles). */
  from: number;
  to: number;
  outer: Ellipse;
  inner: Ellipse;
  /** Where the side before and the side after this corner meet, on the outer and the inner edge. */
  split: { outer: number; inner: number };
  rounded: boolean;
}

/**
 * The borders of a box whose sides are set one by one (top-left coordinates). A sharp box with a
 * centered border gets one line per side. Otherwise each side gets the band it paints, as CSS draws it: the band is the
 * border's stroke (centered on the box edge, or inside it for `align: "inside"`), two sides meet on the line from
 * the band's outer corner to its inner one - the diagonal between two set sides, so a side next to
 * an unset one runs round the whole corner and tapers out. Sides of one color are one shape, so no
 * seam shows where they meet.
 */
export function sideBorderNodes(
  x: number,
  y: number,
  width: number,
  height: number,
  strokeWidth: number,
  sides: SideBorders,
  radius: number | Radii | undefined,
  align: BorderAlign = "center",
): (Line | Path)[] {
  // Inside the box a sharp corner is a band too: two sides meet on its diagonal, as in CSS.
  if (align === "center" && !isRounded(radius))
    return sideLines(x, y, width, height, strokeWidth, sides);

  const r = clampRadii(radius ?? 0, width, height);
  const reach = borderReach(strokeWidth, sides, align);
  const {
    inset,
    width: innerW,
    height: innerH,
    radii: innerRadii,
  } = innerEdge(width, height, r, reach.in);
  const { top: oTop, right: oRight, bottom: oBottom, left: oLeft } = reach.out;

  const q = Math.PI / 2;
  // Clockwise from the top-left; corner i is the one BEFORE side i (top, right, bottom, left).
  const specs: CornerSpec[] = [
    {
      k: { x, y },
      sx: -1,
      sy: -1,
      r: r.tl,
      out: { x: oLeft, y: oTop },
      in: { x: inset.left, y: inset.top },
      from: 2 * q,
    },
    {
      k: { x: x + width, y },
      sx: 1,
      sy: -1,
      r: r.tr,
      out: { x: oRight, y: oTop },
      in: { x: inset.right, y: inset.top },
      from: 3 * q,
    },
    {
      k: { x: x + width, y: y + height },
      sx: 1,
      sy: 1,
      r: r.br,
      out: { x: oRight, y: oBottom },
      in: { x: inset.right, y: inset.bottom },
      from: 0,
    },
    {
      k: { x, y: y + height },
      sx: -1,
      sy: 1,
      r: r.bl,
      out: { x: oLeft, y: oBottom },
      in: { x: inset.left, y: inset.bottom },
      from: q,
    },
  ];
  const corners = specs.map((c, i) => corner(c, innerRadii[i]!));
  const colors = [sides.top, sides.right, sides.bottom, sides.left];

  const same = (a?: Color, b?: Color) =>
    !!a && !!b && a.toPDFColorString() === b.toPDFColorString() && a.getAlpha() === b.getAlpha();
  const fill = (color: Color, commands: PathCommand[]): Path => ({
    type: "path",
    commands,
    fill: color,
    fillRule: "evenodd",
  });

  // One color all round: the band is a ring - the outer edge, then the inner one as a hole. A band
  // that fills the whole box has no hole.
  if (colors.every((c) => same(c, colors[0]))) {
    const ring = (edge: "outer" | "inner"): PathCommand[] => {
      const p = corners[0]![edge].at(corners[0]!.to);
      const cmds: PathCommand[] = [{ op: "m", x: p.x, y: p.y }];
      for (let i = 1; i <= 4; i++) {
        const c = corners[i % 4]!;
        cmds.push(lineTo(c[edge].at(c.from)), ...arc(c, edge, c.from, c.to));
      }
      return [...cmds, { op: "z" }];
    };
    const hole = innerW > 0 && innerH > 0 ? ring("inner") : [];
    return [fill(colors[0]!, [...ring("outer"), ...hole])];
  }

  // Runs of sides in one color; a run starts where the side before it is unset or another color.
  const start = colors.findIndex((c, i) => !same(colors[(i + 3) % 4], c));
  const paths: Path[] = [];
  for (let i = 0; i < 4; ) {
    const first = (start + i) % 4;
    const color = colors[first];
    let n = 1;
    while (i + n < 4 && same(colors[(first + n) % 4], color)) n++;
    i += n;
    if (!color) continue;

    const head = corners[first]!;
    const tail = corners[(first + n) % 4]!;
    const p = head.outer.at(head.split.outer);
    const cmds: PathCommand[] = [
      { op: "m", x: p.x, y: p.y },
      ...arc(head, "outer", head.split.outer, head.to),
    ];
    // Out along the outer edge: corners inside the run are turned whole.
    for (let k = 1; k < n; k++) {
      const c = corners[(first + k) % 4]!;
      cmds.push(lineTo(c.outer.at(c.from)), ...arc(c, "outer", c.from, c.to));
    }
    cmds.push(lineTo(tail.outer.at(tail.from)), ...arc(tail, "outer", tail.from, tail.split.outer));
    // Across the split, and back along the inner edge.
    cmds.push(
      lineTo(tail.inner.at(tail.split.inner)),
      ...arc(tail, "inner", tail.split.inner, tail.from),
    );
    for (let k = n - 1; k >= 1; k--) {
      const c = corners[(first + k) % 4]!;
      cmds.push(lineTo(c.inner.at(c.to)), ...arc(c, "inner", c.to, c.from));
    }
    cmds.push(lineTo(head.inner.at(head.to)), ...arc(head, "inner", head.to, head.split.inner));
    paths.push(fill(color, [...cmds, { op: "z" }]));
  }
  return paths;
}

type Sides = Record<"top" | "right" | "bottom" | "left", number>;

/** How far each side's border reaches out of the box and into it - 0 for an unset side. */
export function borderReach(
  strokeWidth: number,
  sides: SideBorders,
  align: BorderAlign,
): { out: Sides; in: Sides } {
  const out = align === "inside" ? 0 : strokeWidth / 2;
  const into = align === "inside" ? strokeWidth : strokeWidth / 2;
  const each = (d: number): Sides => ({
    top: sides.top ? d : 0,
    right: sides.right ? d : 0,
    bottom: sides.bottom ? d : 0,
    left: sides.left ? d : 0,
  });
  return { out: each(out), in: each(into) };
}

/**
 * The inner edge of a border - where the band ends and the padding box begins, which is also where
 * `overflow: "hidden"` clips. `r` are the box's radii, already clamped to it; the result is relative to
 * the box's top-left, its radii clockwise from the top-left.
 */
export function innerEdge(
  width: number,
  height: number,
  r: ReturnType<typeof clampRadii>,
  into: Sides,
): { inset: Sides; width: number; height: number; radii: [Point, Point, Point, Point] } {
  // Two opposite bands wider than the box meet in its middle instead of crossing, which would turn
  // the inner edge inside out.
  const fit = (a: number, b: number, extent: number) => (a + b > extent ? extent / (a + b) : 1);
  const fy = fit(into.top, into.bottom, height);
  const fx = fit(into.left, into.right, width);
  const inset = {
    top: into.top * fy,
    right: into.right * fx,
    bottom: into.bottom * fy,
    left: into.left * fx,
  };
  // Floored at 0: bands that meet exactly can leave a rounding error just below it.
  const innerW = Math.max(0, width - inset.left - inset.right);
  const innerH = Math.max(0, height - inset.top - inset.bottom);
  // Each radius shrinks by the band (CSS's inner radius, 0 where it runs out) and is clamped to the
  // inner box as the outer ones are to the box, else a large corner runs past it and the even-odd fill
  // cuts into a straight side. The clamp is per EDGE: next to an unset side the radii always fit, so
  // the band still tapers to a single point there.
  const shrink = (c: Point, dx: number, dy: number): Point => ({
    x: c.x > 0 ? Math.max(0, c.x - dx) : 0,
    y: c.y > 0 ? Math.max(0, c.y - dy) : 0,
  });
  const tl = shrink(r.tl, inset.left, inset.top);
  const tr = shrink(r.tr, inset.right, inset.top);
  const br = shrink(r.br, inset.right, inset.bottom);
  const bl = shrink(r.bl, inset.left, inset.bottom);
  const ratio = (extent: number, a: number, b: number) => (a + b > extent ? extent / (a + b) : 1);
  const fTop = ratio(innerW, tl.x, tr.x);
  const fBottom = ratio(innerW, bl.x, br.x);
  const fLeft = ratio(innerH, tl.y, bl.y);
  const fRight = ratio(innerH, tr.y, br.y);
  return {
    inset,
    width: innerW,
    height: innerH,
    radii: [
      { x: tl.x * fTop, y: tl.y * fLeft },
      { x: tr.x * fTop, y: tr.y * fRight },
      { x: br.x * fBottom, y: br.y * fRight },
      { x: bl.x * fBottom, y: bl.y * fLeft },
    ],
  };
}

/**
 * The rect `overflow: "hidden"` clips to, as CSS does: the padding box, inside the border as it is
 * drawn - so a child that spills is cut at the border instead of painting over it.
 */
export function paddingBox(
  x: number,
  y: number,
  width: number,
  height: number,
  strokeWidth: number,
  sides: SideBorders,
  radius: number | Radii | undefined,
  align: BorderAlign,
): { x: number; y: number; width: number; height: number; radius?: Radii } {
  const r = clampRadii(radius ?? 0, width, height);
  const edge = innerEdge(width, height, r, borderReach(strokeWidth, sides, align).in);
  const [tl, tr, br, bl] = edge.radii;
  const inner = { tl, tr, br, bl };
  return {
    x: x + edge.inset.left,
    y: y + edge.inset.top,
    width: edge.width,
    height: edge.height,
    ...(isRounded(inner) ? { radius: inner } : {}),
  };
}

/** A corner before its geometry: where it is, its radius and how far the band reaches there. */
interface CornerSpec {
  /** The box corner; `sx`/`sy` point out of the box (-1 left/top, 1 right/bottom). */
  k: Point;
  sx: number;
  sy: number;
  /** Its radii: `x` along the horizontal edges, `y` along the vertical ones (equal for a circle). */
  r: Point;
  /** How far the band reaches out of the box on the vertical (x) and the horizontal (y) side here -
   *  0 for an unset side - and how far into it. */
  out: Point;
  in: Point;
  /** Where its quarter of the ellipse starts. */
  from: number;
}

/** The corner's outer and inner edge; `innerRadius` is already clamped to the inner box. */
function corner(
  { k, sx, sy, r, out: reach, in: inset, from }: CornerSpec,
  innerRadius: Point,
): Corner {
  const rounded = r.x > 0; // `clampRadii` zeroes both axes of a square corner
  // Outer edge: the radius grows by the band, round the same center.
  const out = { x: k.x + sx * reach.x, y: k.y + sy * reach.y };
  const inn = { x: k.x - sx * inset.x, y: k.y - sy * inset.y };
  const ox = rounded ? r.x + reach.x : 0;
  const oy = rounded ? r.y + reach.y : 0;
  const ellipse = (corner: Point, rx: number, ry: number): Ellipse => {
    const cx = corner.x - sx * rx;
    const cy = corner.y - sy * ry;
    return { rx, ry, at: (t) => ({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }) };
  };
  const outer = ellipse(out, ox, oy);
  const inner = ellipse(inn, innerRadius.x, innerRadius.y);
  const to = from + Math.PI / 2;
  // The two sides meet on the line from the band's outer corner to its inner one.
  const onSplit = (p: Point) => (inn.x - out.x) * (p.y - out.y) - (inn.y - out.y) * (p.x - out.x);
  return {
    from,
    to,
    outer,
    inner,
    split: {
      outer: solve(from, to, (t) => onSplit(outer.at(t))),
      inner: solve(from, to, (t) => onSplit(inner.at(t))),
    },
    rounded,
  };
}

/** The angle in [a, b] where `f` crosses zero (bisection); an end when it does not cross. */
function solve(a: number, b: number, f: (t: number) => number): number {
  let fa = f(a);
  const fb = f(b);
  if (fa === 0 || fa * fb > 0) return Math.abs(fa) <= Math.abs(fb) ? a : b;
  for (let i = 0; i < 52; i++) {
    const m = (a + b) / 2;
    const fm = f(m);
    if (fa * fm <= 0) b = m;
    else {
      a = m;
      fa = fm;
    }
  }
  return (a + b) / 2;
}

function lineTo(p: Point): PathCommand {
  return { op: "l", x: p.x, y: p.y };
}

/** The corner's outer or inner edge from angle t0 to t1 (at most a quarter): one cubic, or none. */
function arc(corner: Corner, edge: "outer" | "inner", t0: number, t1: number): PathCommand[] {
  if (!corner.rounded || t0 === t1) return [];
  const { rx, ry, at } = corner[edge];
  const p0 = at(t0);
  const p3 = at(t1);
  const k = (4 / 3) * Math.tan((t1 - t0) / 4);
  return [
    {
      op: "c",
      x1: p0.x - k * rx * Math.sin(t0),
      y1: p0.y + k * ry * Math.cos(t0),
      x2: p3.x + k * rx * Math.sin(t1),
      y2: p3.y - k * ry * Math.cos(t1),
      x: p3.x,
      y: p3.y,
    },
  ];
}

/** One line per present side, along the box edges - the sharp case, as cells draw a grid. */
function sideLines(
  x: number,
  y: number,
  width: number,
  height: number,
  strokeWidth: number,
  sides: SideBorders,
): Line[] {
  const lines: Line[] = [];
  const add = (x1: number, y1: number, x2: number, y2: number, stroke?: Color) => {
    if (stroke) lines.push({ type: "line", x1, y1, x2, y2, stroke, strokeWidth });
  };
  add(x, y, x + width, y, sides.top);
  add(x, y + height, x + width, y + height, sides.bottom);
  add(x, y, x, y + height, sides.left);
  add(x + width, y, x + width, y + height, sides.right);
  return lines;
}

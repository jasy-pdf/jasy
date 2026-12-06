import { Color } from "../common/color.ts";
import type { Affine } from "../common/affine.ts";
import type { Gradient, Path, PathCommand } from "../ir/display-list.ts";
import type { ColorGlyphLayer, GlyphPathCommand, Paint, TTFParser } from "../utils/ttf-parser.ts";
import { quadToCubic } from "../vector/path.ts";

/** One color glyph as filled paths, one per layer, its pen at `x` on the run's baseline. */
export function colorGlyphNodes(
  source: TTFParser,
  layers: ColorGlyphLayer[],
  x: number,
  baselineY: number,
  fontSize: number,
  foreground: Color,
): Path[] {
  const nodes: Path[] = [];
  const scale = fontSize / source.unitsPerEm;
  for (const layer of layers) {
    const commands = glyphToPath(
      source.getGlyphPath(layer.glyphId),
      x,
      baselineY,
      scale,
      layer.transform,
    );
    if (commands.length === 0) continue; // an empty layer outline draws nothing
    const paint = layer.paint;
    let fill;
    if (paint.type === "solid") {
      const c = paint.color;
      fill = c ? new Color(c.r, c.g, c.b, c.a / 255) : foreground; // null -> foreground
    } else {
      fill = toGradient(paint, x, baselineY, scale, foreground, layer.transform);
    }
    nodes.push({ type: "path", commands, fill });
  }
  return nodes;
}

// Maps a glyph outline (font units, y-up) to absolute IR path commands at the pen origin, scaling
// by `scale` and flipping the axis into the engine's top-left space (the seam flips it once more
// to PDF space). TrueType quadratics become cubics: C1 = P0 + 2/3(C-P0), C2 = P1 + 2/3(C-P1).
function glyphToPath(
  cmds: GlyphPathCommand[],
  originX: number,
  baselineY: number,
  scale: number,
  transform?: Affine,
): PathCommand[] {
  // Apply the layer's affine (font units) first, then scale to points, position at the pen origin
  // and flip into engine space. `mapX`/`mapY` take BOTH glyph coords because an affine mixes them.
  const [a, b, c, d, e, f] = transform ?? [1, 0, 0, 1, 0, 0];
  const mapX = (gx: number, gy: number): number => originX + (a * gx + c * gy + e) * scale;
  const mapY = (gx: number, gy: number): number => baselineY - (b * gx + d * gy + f) * scale;
  const out: PathCommand[] = [];
  let curX = 0;
  let curY = 0;
  for (const cmd of cmds) {
    if (cmd.type === "M") {
      curX = mapX(cmd.x, cmd.y);
      curY = mapY(cmd.x, cmd.y);
      out.push({ op: "m", x: curX, y: curY });
    } else if (cmd.type === "L") {
      curX = mapX(cmd.x, cmd.y);
      curY = mapY(cmd.x, cmd.y);
      out.push({ op: "l", x: curX, y: curY });
    } else if (cmd.type === "Q") {
      const endX = mapX(cmd.x, cmd.y);
      const endY = mapY(cmd.x, cmd.y);
      out.push(quadToCubic(curX, curY, mapX(cmd.cx, cmd.cy), mapY(cmd.cx, cmd.cy), endX, endY));
      curX = endX;
      curY = endY;
    } else {
      out.push({ op: "z" });
    }
  }
  return out;
}

// Maps a COLR v1 gradient paint (font-unit coordinates) into an IR `Gradient` positioned at the
// pen origin, using the SAME scale + baseline flip as the glyph outline so the gradient axis lines
// up with the shape. Radii scale uniformly (the em scale is uniform). A null stop color (the COLR
// "use foreground" sentinel) becomes the text color.
function toGradient(
  paint: Exclude<Paint, { type: "solid" }>,
  originX: number,
  baselineY: number,
  scale: number,
  foreground: Color,
  transform?: Affine,
): Gradient {
  const [a, b, c, d, e, f] = transform ?? [1, 0, 0, 1, 0, 0];
  const mapX = (gx: number, gy: number): number => originX + (a * gx + c * gy + e) * scale;
  const mapY = (gx: number, gy: number): number => baselineY - (b * gx + d * gy + f) * scale;
  // A radius has no single value under a general affine (a circle can shear into an ellipse); use
  // the affine's geometric-mean scale sqrt(|det|) times the em scale - exact for uniform scaling.
  const radiusScale = scale * Math.sqrt(Math.abs(a * d - b * c));
  const stops = paint.stops.map((s) => ({
    offset: s.offset,
    color: s.color ? new Color(s.color.r, s.color.g, s.color.b, s.color.a / 255) : foreground,
  }));

  if (paint.type === "linearGradient") {
    return {
      type: "linear",
      x0: mapX(paint.p0[0], paint.p0[1]),
      y0: mapY(paint.p0[0], paint.p0[1]),
      x1: mapX(paint.p1[0], paint.p1[1]),
      y1: mapY(paint.p1[0], paint.p1[1]),
      stops,
      extend: paint.extend,
    };
  }
  return {
    type: "radial",
    x0: mapX(paint.c0[0], paint.c0[1]),
    y0: mapY(paint.c0[0], paint.c0[1]),
    r0: paint.c0[2] * radiusScale,
    x1: mapX(paint.c1[0], paint.c1[1]),
    y1: mapY(paint.c1[0], paint.c1[1]),
    r1: paint.c1[2] * radiusScale,
    stops,
    extend: paint.extend,
  };
}

import type { Color } from "../common/color.ts";
import type { Gradient, GradientStop } from "../ir/display-list.ts";

/**
 * Where each stop sits on the shading's 0..1 domain, at the precision `/Bounds` is written with: the
 * first at 0, the last at 1, the ones between at their offsets. An inner stop ON an end is moved in by
 * one step: the shading extends its end values, which must be the outermost stop's, so a hard edge
 * there needs a piece of its own.
 */
export function stopPositions(stops: GradientStop[]): number[] {
  const step = 1e-4;
  const last = stops.length - 1;
  return stops.map((s, i) =>
    i === 0
      ? 0
      : i === last
        ? 1
        : Math.min(1 - step, Math.max(step, Math.round(s.offset / step) * step)),
  );
}

/** Each stop's opacity, times the gradient's own. */
export function stopAlphas(g: Gradient): number[] {
  const a = g.alpha ?? 1;
  return g.stops.map((s) => s.color.getAlpha() * a);
}

/**
 * The color at `n` even steps from one stop to the next, interpolated PREMULTIPLIED as CSS does: a
 * stop counts by its alpha, so a fade to `transparent` keeps the other stop's color instead of
 * passing through black. 8-bit RGB triples, for one sampled piece; the alpha goes into the soft mask.
 */
export function premultipliedSamples(from: Color, to: Color, n = 256): Uint8Array {
  const out = new Uint8Array(n * 3);
  const c0 = from.toArray();
  const c1 = to.toArray();
  for (let k = 0; k < n; k++) {
    const u = k / (n - 1);
    let w0 = from.getAlpha() * (1 - u);
    let w1 = to.getAlpha() * u;
    // On a transparent stop itself both weights vanish: take the color it fades into (the limit), and
    // between two transparent stops, which the mask hides anyway, the plain mix.
    if (w0 + w1 === 0)
      [w0, w1] =
        from.getAlpha() + to.getAlpha() > 0 ? [from.getAlpha(), to.getAlpha()] : [1 - u, u];
    for (let ch = 0; ch < 3; ch++) {
      out[k * 3 + ch] = Math.round((c0[ch]! * w0 + c1[ch]! * w1) / (w0 + w1));
    }
  }
  return out;
}

/** Where the objects of a shading go: the document being written, or an update appended to one. */
export interface ObjectSink {
  add(content: string): number;
  stream(dict: string, data: Uint8Array): number;
}

/** A transparency graphics state: `ca` for fills, `CA` for strokes, as written (three decimals). */
export const extGStateDict = (ca: string, CA: string): string =>
  `<< /Type /ExtGState /ca ${ca} /CA ${CA} >>`;

/**
 * The objects of a gradient as a PDF shading, written to `sink`. A shading is DeviceRGB and has no
 * alpha channel: one opacity on every stop comes back as `alpha`, for a plain fill-alpha state; stops
 * that DIFFER paint their color premultiplied (as CSS) under a luminosity soft mask whose gray is the
 * alpha, and `smask` is the graphics state object that selects it.
 */
export function gradientObjects(
  g: Gradient,
  sink: ObjectSink,
): { shading: number; alpha?: number; smask?: number } {
  const alphas = stopAlphas(g);
  const uniform = alphas.every((a) => a === alphas[0]);
  const rgb = g.stops.map((s) => s.color.toPDFColorString());
  const color = shadingFunction(sink, g.stops, (i, j) =>
    uniform
      ? linearFunction(sink, rgb[i]!, rgb[j]!)
      : sink.stream(
          "/FunctionType 0 /Domain [0 1] /Range [0 1 0 1 0 1] /Size [256] /BitsPerSample 8",
          premultipliedSamples(g.stops[i]!.color, g.stops[j]!.color),
        ),
  );
  const shading = sink.add(shadingDict(g, "DeviceRGB", color));
  if (uniform) return { shading, alpha: alphas[0] ?? 1 };
  // The mask paints the same shading in gray, alpha as the value; the group is drawn in the space
  // the `gs` is set in, which is the one the color shading is painted in.
  const alpha = sink.add(
    shadingDict(
      g,
      "DeviceGray",
      shadingFunction(sink, g.stops, (i, j) =>
        linearFunction(sink, alphas[i]!.toFixed(3), alphas[j]!.toFixed(3)),
      ),
    ),
  );
  const group = sink.stream(
    "/Type /XObject /Subtype /Form /BBox [-32000 -32000 32000 32000] " +
      "/Group << /Type /Group /S /Transparency /CS /DeviceGray >> " +
      `/Resources << /Shading << /Sh0 ${alpha} 0 R >> >>`,
    new TextEncoder().encode("/Sh0 sh"),
  );
  const smask = sink.add(
    `<< /Type /ExtGState /SMask << /Type /Mask /S /Luminosity /G ${group} 0 R >> >>`,
  );
  return { shading, smask };
}

// The shading dictionary: axial or radial, over the gradient's coordinates.
function shadingDict(g: Gradient, space: "DeviceRGB" | "DeviceGray", fn: number): string {
  const n = (x: number): string => x.toFixed(3);
  const coords =
    g.type === "linear"
      ? `${n(g.x0)} ${n(g.y0)} ${n(g.x1)} ${n(g.y1)}`
      : `${n(g.x0)} ${n(g.y0)} ${n(g.r0)} ${n(g.x1)} ${n(g.y1)} ${n(g.r1)}`;
  const shadingType = g.type === "linear" ? 2 : 3;
  // PDF shadings extend by clamping the end colors; "repeat"/"reflect" would need a tiling pattern,
  // so we approximate them as clamp (pad) for now - correct for the common pad case.
  return (
    `<< /ShadingType ${shadingType} /ColorSpace /${space} /Coords [${coords}] ` +
    `/Function ${fn} 0 R /Extend [true true] >>`
  );
}

// The PDF function mapping t in [0,1] along the stops, one `piece(i, j)` from stop i to stop j per
// interval, stitched (FunctionType 3) when there is more than one. An interval of zero width (two
// stops at one offset, a hard edge) is skipped: /Bounds must strictly increase.
function shadingFunction(
  sink: ObjectSink,
  stops: GradientStop[],
  piece: (from: number, to: number) => number,
): number {
  // Malformed / empty color line: fall back to opaque black instead of indexing an empty array.
  if (stops.length === 0) return linearFunction(sink, "0 0 0", "0 0 0");
  if (stops.length === 1) return piece(0, 0);
  const at = stopPositions(stops).map((p) => p.toFixed(4));
  const starts = at.slice(0, -1).flatMap((p, i) => (Number(at[i + 1]) > Number(p) ? [i] : []));
  if (starts.length === 1) return piece(starts[0]!, starts[0]! + 1);
  const functions = starts.map((i) => `${piece(i, i + 1)} 0 R`).join(" ");
  const bounds = starts
    .slice(1)
    .map((i) => at[i])
    .join(" ");
  const encode = starts.map(() => "0 1").join(" ");
  return sink.add(
    `<< /FunctionType 3 /Domain [0 1] /Functions [${functions}] /Bounds [${bounds}] /Encode [${encode}] >>`,
  );
}

function linearFunction(sink: ObjectSink, c0: string, c1: string): number {
  return sink.add(`<< /FunctionType 2 /Domain [0 1] /C0 [${c0}] /C1 [${c1}] /N 1 >>`);
}

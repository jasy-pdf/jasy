import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Page,
  Text,
  renderPdf,
  type BoxOptions,
} from "../../../src/lib/api/index.ts";
import type { IRNode, Path, Rect } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";

// `borderAlign: "inside"` (#111): the border is painted inside the box, as Chrome paints it, where the
// default strokes it centered on the edge. Layout is the same either way.

const X = 40;
const Y = 40;
const W = 200;
const H = 100;

const doc = (opts: BoxOptions, children = [] as ReturnType<typeof Text>[]) =>
  Document([Page({ margin: 40 }, [Column([Box({ width: W, height: H, ...opts }, children)])])]);

const nodesOf = async (opts: BoxOptions): Promise<IRNode[]> =>
  (await drawnNodes(() => renderPdf(doc(opts))))[0]!;

/** Every point a path passes through or bends towards. */
const points = (p: Path) =>
  p.commands.flatMap((c) =>
    c.op === "z" ? [] : c.op === "c" ? [c.x1, c.y1, c.x2, c.y2, c.x, c.y] : [c.x, c.y],
  );

/** The painted extent of a path: [minX, minY, maxX, maxY]. */
const extent = (p: Path) => {
  const xy = points(p);
  const xs = xy.filter((_, i) => i % 2 === 0);
  const ys = xy.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));

/** Whether the path runs through (x, y) - a line or a curve ends there. */
const passes = (p: Path, x: number, y: number) =>
  p.commands.some((c) => c.op !== "z" && Math.abs(c.x - x) < 1e-9 && Math.abs(c.y - y) < 1e-9);

describe("the default border is centered on the box edge", () => {
  it("one stroked rect along the edge", async () => {
    const rect = (await nodesOf({ border: "black", borderWidth: 8 })).find(
      (n): n is Rect => n.type === "rect",
    )!;
    expect(rect).toMatchObject({ x: X, y: Y, width: W, height: H, strokeWidth: 8 });
  });
});

describe('borderAlign: "inside"', () => {
  it("a sharp box: one ring from the box edge to 8 inside it", async () => {
    const nodes = await nodesOf({ border: "black", borderWidth: 8, borderAlign: "inside" });
    expect(nodes.some((n) => n.type === "line")).toBe(false);
    const ring = nodes.find((n): n is Path => n.type === "path")!;
    expect(ring.fillRule).toBe("evenodd");
    near(extent(ring), [X, Y, X + W, Y + H]);
    for (const [x, y] of [
      [X, Y],
      [X + W, Y + H],
      [X + 8, Y + 8],
      [X + W - 8, Y + H - 8],
    ] as const)
      expect(passes(ring, x, y)).toBe(true);
  });

  it("a rounded box: one ring whose outer edge is the box with its radius", async () => {
    const nodes = await nodesOf({
      border: "black",
      borderWidth: 8,
      radius: 20,
      borderAlign: "inside",
    });
    const rings = nodes.filter((n): n is Path => n.type === "path");
    expect(rings).toHaveLength(1);
    const ring = rings[0]!;
    expect(ring.fillRule).toBe("evenodd");
    near(extent(ring), [X, Y, X + W, Y + H]);
    // The outer edge leaves the top-left curve at x + 20 on the top edge; the inner edge at x + 20,
    // 8 lower, on a radius of 12.
    expect(passes(ring, X + 20, Y)).toBe(true);
    expect(passes(ring, X + 20, Y + 8)).toBe(true);
  });

  it("a radius smaller than half the border still rounds the outer edge", async () => {
    const ring = (
      await nodesOf({ border: "black", borderWidth: 8, radius: 2, borderAlign: "inside" })
    ).find((n): n is Path => n.type === "path")!;
    near(extent(ring), [X, Y, X + W, Y + H]);
    // Out along the top edge from x + 2, round the corner to y + 2; the inner corner is square at 8.
    expect(passes(ring, X + 2, Y)).toBe(true);
    expect(passes(ring, X, Y + 2)).toBe(true);
    expect(passes(ring, X + 8, Y + 8)).toBe(true);
  });

  it("the background fills the whole box under the border", async () => {
    const fill = (
      await nodesOf({ border: "black", bg: "#eeeeee", borderWidth: 8, borderAlign: "inside" })
    ).find((n): n is Rect => n.type === "rect")!;
    expect(fill).toMatchObject({ x: X, y: Y, width: W, height: H, strokeWidth: 0 });
    expect(fill.fill).toBeDefined();
  });

  it("per-side borders: each band lies inside the box", async () => {
    const bands = (
      await nodesOf({
        borderWidth: 8,
        radius: 20,
        borderTop: "red",
        borderLeft: "blue",
        borderAlign: "inside",
      })
    ).filter((n): n is Path => n.type === "path");
    expect(bands).toHaveLength(2);
    for (const band of bands) {
      const [x0, y0, x1, y1] = extent(band);
      expect(x0).toBeGreaterThanOrEqual(X - 1e-9);
      expect(y0).toBeGreaterThanOrEqual(Y - 1e-9);
      expect(x1).toBeLessThanOrEqual(X + W + 1e-9);
      expect(y1).toBeLessThanOrEqual(Y + H + 1e-9);
    }
  });

  it("a sharp side next to an unset one runs to the corner", async () => {
    const bands = (
      await nodesOf({ borderWidth: 8, borderLeft: "blue", borderAlign: "inside" })
    ).filter((n): n is Path => n.type === "path");
    expect(bands).toHaveLength(1);
    near(extent(bands[0]!), [X, Y, X + 8, Y + H]);
  });

  it("two colors meet on the diagonal of a sharp corner, as in Chrome", async () => {
    const [top] = (
      await nodesOf({
        borderWidth: 8,
        borderTop: "red",
        borderLeft: "blue",
        borderAlign: "inside",
      })
    ).filter((n): n is Path => n.type === "path");
    near(extent(top!), [X, Y, X + W, Y + 8]);
    expect(passes(top!, X, Y)).toBe(true);
    expect(passes(top!, X + 8, Y + 8)).toBe(true);
  });

  it("does not move the content", async () => {
    const at = async (borderAlign?: "inside") =>
      (
        await drawnNodes(() =>
          renderPdf(doc({ border: "black", borderWidth: 8, borderAlign }, [Text("content")])),
        )
      )[0]!.find((n) => n.type === "text");
    expect(await at("inside")).toEqual(await at());
  });

  it("holds on every piece of a box split across pages", async () => {
    const pages = await drawnNodes(() =>
      renderPdf(
        Document([
          Page({ margin: 40 }, [
            Box(
              { border: "black", borderWidth: 8, radius: 20, borderAlign: "inside" },
              Array.from({ length: 80 }, (_, i) => Text(`line ${i}`)),
            ),
          ]),
        ]),
      ),
    );
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      expect(page.some((n) => n.type === "path" && n.fillRule === "evenodd")).toBe(true);
      expect(page.some((n) => n.type === "rect" && n.strokeWidth > 0)).toBe(false);
    }
  });
});

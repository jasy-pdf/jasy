import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Page,
  Positioned,
  renderPdf,
  type BoxOptions,
} from "../../../src/lib/api/index.ts";
import type { IRNode } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";

// `overflow: "hidden"` clips where CSS clips: at the inner edge of the border (the padding box), so
// a child that spills is cut there and never paints over the border.

const X = 40;
const Y = 40;
const W = 200;
const H = 100;

const clipOf = async (opts: BoxOptions) => {
  const nodes: IRNode[] = (
    await drawnNodes(() =>
      renderPdf(
        Document([
          Page({ margin: 40 }, [
            Column([
              Box({ width: W, height: H, overflow: "hidden", relative: true, ...opts }, [
                Positioned(
                  { top: -50, left: -50 },
                  Box({ width: 400, height: 300, bg: "red" }, []),
                ),
              ]),
            ]),
          ]),
        ]),
      ),
    )
  )[0]!;
  return nodes.find((n) => n.type === "clip-push")!;
};

describe('overflow: "hidden" clips at the inner edge of the border', () => {
  it("without a border, at the box", async () => {
    expect(await clipOf({})).toEqual({ type: "clip-push", x: X, y: Y, width: W, height: H });
  });

  it("a centered border: half its width inside the edge", async () => {
    expect(await clipOf({ border: "black", borderWidth: 8 })).toEqual({
      type: "clip-push",
      x: X + 4,
      y: Y + 4,
      width: W - 8,
      height: H - 8,
    });
  });

  it("a border inside the box: its full width", async () => {
    expect(await clipOf({ border: "black", borderWidth: 8, borderAlign: "inside" })).toEqual({
      type: "clip-push",
      x: X + 8,
      y: Y + 8,
      width: W - 16,
      height: H - 16,
    });
  });

  it("the corners round by the radius minus the border, as in CSS", async () => {
    const r = { x: 12, y: 12 };
    expect(
      await clipOf({ border: "black", borderWidth: 8, borderAlign: "inside", radius: 20 }),
    ).toMatchObject({ x: X + 8, y: Y + 8, radius: { tl: r, tr: r, br: r, bl: r } });
  });

  it("a radius smaller than the border leaves a square clip", async () => {
    expect(
      await clipOf({ border: "black", borderWidth: 8, borderAlign: "inside", radius: 4 }),
    ).not.toHaveProperty("radius");
  });

  it("per-side borders: only the set sides move the edge", async () => {
    expect(await clipOf({ borderTop: "black", borderWidth: 8, borderAlign: "inside" })).toEqual({
      type: "clip-push",
      x: X,
      y: Y + 8,
      width: W,
      height: H - 8,
    });
  });
});

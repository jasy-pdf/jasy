import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Page,
  Positioned,
  renderPdf,
  type PositionedInsets,
} from "../../../../src/lib/api/index.ts";
import type { Rect } from "../../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../../support/drawn.ts";

// A `relative` Box with a border frames its `Positioned` children INSIDE the border, where its flow
// content starts too - as Flutter (a Container's border insets its Stack) and CSS (the padding box).

const X = 40;
const Y = 40;
const W = 200;
const H = 100;
const B = 8;

/** The drawn rect of the positioned child (the only red one). */
const placed = async (insets: PositionedInsets, borderWidth = B) => {
  const nodes = (
    await drawnNodes(() =>
      renderPdf(
        Document([
          Page({ margin: 40 }, [
            Column([
              Box({ width: W, height: H, relative: true, border: "black", borderWidth }, [
                Positioned(insets, Box({ width: 30, height: 20, bg: "#ff0000" }, [])),
              ]),
            ]),
          ]),
        ]),
      ),
    )
  )[0]!;
  const r = nodes.find((n): n is Rect => n.type === "rect" && n.fill !== undefined)!;
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

describe("Positioned in a bordered relative Box", () => {
  it("top/left 0 is inside the border", async () => {
    expect(await placed({ top: 0, left: 0 })).toMatchObject({ x: X + B, y: Y + B });
  });

  it("bottom/right 0 is inside the border", async () => {
    expect(await placed({ bottom: 0, right: 0 })).toMatchObject({
      x: X + W - B - 30,
      y: Y + H - B - 20,
    });
  });

  it("an anchor centers in the box inside the border", async () => {
    expect(await placed({ h: "center", v: "center" })).toMatchObject({
      x: X + (W - 30) / 2,
      y: Y + (H - 20) / 2,
    });
    expect(await placed({ h: "end", v: "end" })).toMatchObject({
      x: X + W - B - 30,
      y: Y + H - B - 20,
    });
  });

  it("pinned on both sides it stretches across the inside", async () => {
    const r = await placed({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(r).toMatchObject({ x: X + B, y: Y + B });
  });

  it("without a border nothing moves", async () => {
    expect(await placed({ top: 0, left: 0 }, 0)).toMatchObject({ x: X, y: Y });
  });
});

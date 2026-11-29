import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Image,
  Page,
  Text,
  renderPdf,
  type CornerInput,
  type RadiusInput,
} from "../../../src/lib/api/index.ts";
import { toRadius } from "../../../src/lib/api/dimension.ts";
import { resolveRadius } from "../../../src/lib/common/radius.ts";
import { clampRadii } from "../../../src/lib/ir/display-list.ts";
import type { Image as ImageNode, IRNode, Path, Rect } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";
import { pngFile } from "../support/image-file.ts";

// Percentage and elliptical corners (#104). A percentage resolves against the box's WIDTH
// horizontally and its HEIGHT vertically, as CSS does; an elliptical corner is [horizontal, vertical].

const box = (radius: RadiusInput, w = 200, h = 100, extra: object = {}) =>
  Document([
    Page({ margin: 40 }, [
      Column([Box({ bg: "#dddddd", borderWidth: 0, width: w, height: h, radius, ...extra }, [])]),
    ]),
  ]);

const nodesOf = async (doc: ReturnType<typeof box>): Promise<IRNode[]> =>
  (await drawnNodes(() => renderPdf(doc)))[0]!;

const rectRadius = async (radius: RadiusInput, w?: number, h?: number) =>
  (await nodesOf(box(radius, w, h))).find((n): n is Rect => n.type === "rect")!.radius;

/** The curve/line operators of the drawn path, which is what a radius changes. */
const pathOps = async (radius: RadiusInput, w?: number, h?: number) =>
  (
    (await renderPdf(box(radius, w, h), { compress: false })).match(/^[\d.\- ]+(?:m|l|c)$/gm) ?? []
  ).join("\n");

const all = (x: number, y: number) => ({ tl: { x, y }, tr: { x, y }, br: { x, y }, bl: { x, y } });

describe("a percentage", () => {
  it("50% makes a square a circle", async () => {
    expect(await rectRadius("50%", 100, 100)).toEqual(all(50, 50));
    // The four curves meet: no straight edge is left between them.
    const ops = (await pathOps("50%", 100, 100)).split("\n");
    expect(ops.filter((l) => l.endsWith(" c"))).toHaveLength(4);
    expect(ops).toContain("90.000 801.890 l"); // the top "edge" starts and ends at its middle, x 90
  });

  it("50% makes a rectangle an ellipse: width horizontally, height vertically", async () => {
    expect(await rectRadius("50%")).toEqual(all(100, 50));
  });

  it("resolves per axis inside one corner", async () => {
    expect((await rectRadius({ topLeft: ["10%", 20] }))!).toMatchObject({ tl: { x: 20, y: 20 } });
    expect((await rectRadius({ topLeft: [20, "10%"] }))!).toMatchObject({ tl: { x: 20, y: 10 } });
  });

  it("past 50% the corners scale down together into the same ellipse, as in CSS", async () => {
    expect(await pathOps("100%")).toBe(await pathOps("50%"));
  });
});

describe("an elliptical corner", () => {
  it("runs 30 along the top edge and 10 down the side", async () => {
    const ops = await pathOps({ topLeft: [30, 10] });
    // The box is 200x100 at x=40; its top-left in PDF coordinates is (40, 801.890).
    expect(ops).toContain("70.000 801.890 l");
    expect(ops).toMatch(/ 40\.000 791\.890 c$/m);
  });

  it("differs from a circular corner of either size", async () => {
    const ellipse = await pathOps({ topLeft: [30, 10] });
    expect(ellipse).not.toBe(await pathOps({ topLeft: 30 }));
    expect(ellipse).not.toBe(await pathOps({ topLeft: 10 }));
  });

  it("takes the CSS tuple order around it", async () => {
    expect(await rectRadius([[30, 10], 0, "10%", 0])).toEqual({
      tl: { x: 30, y: 10 },
      tr: 0,
      br: { x: 20, y: 10 },
      bl: 0,
    });
  });

  it("is square when either radius is 0, as in CSS", async () => {
    expect(await pathOps({ topLeft: [30, 0] })).toBe(await pathOps(0 as RadiusInput));
  });

  it("a square corner still counts toward the overlap, as in CSS and Chrome", () => {
    // 100x100: the top edge holds 100 + 100 of horizontal radii, so every corner scales by 1/2 - the
    // top-left is then drawn square, the top-right is 50 x 50 (measured in Chrome).
    const r = clampRadii({ tl: { x: 100, y: 0 }, tr: { x: 100, y: 100 } }, 100, 100);
    expect(r.tl).toEqual({ x: 0, y: 0 });
    expect(r.tr).toEqual({ x: 50, y: 50 });
  });
});

describe("every drawn copy of the box uses the resolved corners", () => {
  it("the clip of overflow: hidden", async () => {
    const nodes = await nodesOf(
      Document([
        Page({ margin: 40 }, [
          Column([
            Box({ width: 200, height: 100, radius: "50%", overflow: "hidden" }, [Text("clipped")]),
          ]),
        ]),
      ]),
    );
    expect(nodes.find((n) => n.type === "clip-push")).toMatchObject({ radius: all(100, 50) });
  });

  it("per-side borders round the same ellipse", async () => {
    const bands = async (radius: RadiusInput) =>
      (
        await nodesOf(
          box(radius, 200, 100, { borderWidth: 2, borderTop: "red", borderLeft: "blue" }),
        )
      )
        .filter((n): n is Path => n.type === "path")
        .map((p) => p.commands);
    const percent = await bands("50%");
    expect(percent.length).toBeGreaterThan(0);
    const e: CornerInput = [100, 50];
    expect(percent).toEqual(await bands([e, e, e, e]));
    expect(percent).not.toEqual(await bands(50));
  });

  it("an image rounds against its own box", async () => {
    const nodes = await nodesOf(
      Document([
        Page({ margin: 40 }, [
          Column([Image(pngFile(), { width: 200, height: 100, radius: "50%" })]),
        ]),
      ]),
    );
    const image = nodes.find((n): n is ImageNode => n.type === "image")!;
    expect(image.radius).toEqual(all(100, 50));
    expect(image.clip).toBeDefined();
  });
});

describe("points stay what they were", () => {
  it("a number or a corner in points passes through untouched", () => {
    expect(resolveRadius(8, 200, 100)).toBe(8);
    expect(resolveRadius(toRadius({ topLeft: 12 }), 200, 100)).toEqual({
      tl: 12,
      tr: undefined,
      br: undefined,
      bl: undefined,
    });
  });
});

describe("an invalid radius is a named error", () => {
  it("a string that is not a percentage", () => {
    expect(() => toRadius("50px" as RadiusInput)).toThrow(/Invalid radius "50px".*"50%"/);
    expect(() => toRadius("-10%" as RadiusInput)).toThrow(/Invalid radius/);
  });

  it("a corner that is not [horizontal, vertical]", () => {
    expect(() => toRadius({ topLeft: [1, 2, 3] as never })).toThrow(/\[horizontal, vertical\]/);
  });

  it("a list that is not four corners", () => {
    expect(() => toRadius([30, 10] as never)).toThrow(
      /\[topLeft, topRight, bottomRight, bottomLeft\]/,
    );
  });
});

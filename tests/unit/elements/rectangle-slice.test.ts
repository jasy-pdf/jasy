import { describe, it, expect, vi } from "vitest";
import {
  Box,
  Column,
  Document,
  Page,
  PageBreak,
  Text,
  renderToBytes,
} from "../../../src/lib/api/index.ts";
import type { BoxOptions } from "../../../src/lib/api/layout.ts";
import { Flow, Region } from "../../../src/lib/api/flow.ts";
import { FlowElement } from "../../../src/lib/elements/layout/flow-element.ts";
import type { ClipPush, IRNode, Line, Rect } from "../../../src/lib/ir/display-list.ts";
import { Color } from "../../../src/lib/common/color.ts";
import { drawnNodes } from "../support/drawn.ts";
import { ContainerElement } from "../../../src/lib/elements/container-element.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";

// A Box split across pages with `decorationBreak: "slice"` is one box cut apart: open where it was
// cut (no border, no padding, square corners), reaching down to the cut, as Chrome draws
// `box-decoration-break: slice`. The page body is 272pt tall, from y 24 to 296.

const BG = "#eef3fb";
const rgb = (c: unknown) => (c instanceof Color ? c.toArray().join() : "");
const isBg = (n: IRNode): n is Rect => n.type === "rect" && rgb(n.fill) === "238,243,251";
const blocks = (page: IRNode[]) =>
  page.filter((n): n is Rect => n.type === "rect" && rgb(n.fill) === "255,0,0");

async function pages(count: number, opts: BoxOptions) {
  const box = Box({ bg: BG, ...opts }, [
    Column(Array.from({ length: count }, () => Box({ height: 50, bg: "red" }, []))),
  ]);
  return drawnNodes(() =>
    renderToBytes(Document([Page({ size: { width: 300, height: 320 }, margin: 24 }, [box])])),
  );
}

const draw = (body: PDFElement) =>
  drawnNodes(() =>
    renderToBytes(Document([Page({ size: { width: 300, height: 320 }, margin: 24 }, [body])]), {
      onOverflow: "error",
    }),
  );
const block = (height: number) => Box({ height, bg: "red" }, []);

const framed = { border: "blue", borderWidth: 4, padding: 16, radius: 14 } as const;

describe('decorationBreak: "slice"', () => {
  it("holds what fits down to the cut: no bottom border or padding is reserved there", async () => {
    // Clone keeps 4 + 16 at both ends of each piece (232pt for content), slice only at the top (252).
    const clone = await pages(9, framed);
    const slice = await pages(9, { ...framed, decorationBreak: "slice" });
    expect(blocks(clone[0]!)).toHaveLength(4);
    expect(blocks(slice[0]!)).toHaveLength(5);
  });

  it("continues at the very top of the next page, with no border or padding above", async () => {
    const [, second] = await pages(9, { ...framed, decorationBreak: "slice" });
    expect(blocks(second!)[0]!.y).toBe(24);
    const [, cloned] = await pages(9, framed);
    expect(blocks(cloned!)[0]!.y).toBe(44); // 24 + border 4 + padding 16
  });

  it("reaches down to the cut, and only the closed edges are rounded", async () => {
    const [first, second] = await pages(9, { ...framed, decorationBreak: "slice" });
    const top = first!.find(isBg)!;
    expect(top.y + top.height).toBe(296);
    expect(top.radius).toEqual({ tl: 14, tr: 14, br: 0, bl: 0 });
    const end = second!.find(isBg)!;
    expect(end.height).toBe(4 * 50 + 16 + 4); // the last piece ends in its padding and border
    expect(end.radius).toEqual({ tl: 0, tr: 0, br: 14, bl: 14 });
  });

  it("a piece in the middle is open at both ends and fills the page", async () => {
    const [, middle] = await pages(14, { ...framed, decorationBreak: "slice" });
    const bg = middle!.find(isBg)!;
    expect([bg.y, bg.height]).toEqual([24, 272]);
    expect(bg.radius).toEqual({ tl: 0, tr: 0, br: 0, bl: 0 });
  });

  it("draws no border along a cut", async () => {
    const lines = (page: IRNode[]) =>
      page.filter((n): n is Line => n.type === "line").map((l) => [l.y1, l.y2]);
    const [first, second] = await pages(9, { border: "blue", decorationBreak: "slice" });
    expect(lines(first!)).not.toContainEqual([296, 296]); // no bottom edge on the first piece
    expect(lines(second!)).not.toContainEqual([24, 24]); // no top edge on the second
    expect(lines(first!)).toContainEqual([24, 24]);
  });

  it("keeps per-side borders, less the cut ones", async () => {
    const sides = { borderTop: "blue", borderBottom: "green", decorationBreak: "slice" } as const;
    const lines = (page: IRNode[]) =>
      page.filter((n): n is Line => n.type === "line").map((l) => rgb(l.stroke));
    const [first, second] = await pages(9, sides);
    expect(lines(first!)).toEqual(["0,0,255"]);
    expect(lines(second!)).toEqual(["0,128,0"]);
  });

  it("a box that would end in the space of its own bottom edge splits as clone does", async () => {
    // 5 blocks fill 252pt: they fit only without the bottom edge, so the box cannot end on this page.
    // It splits where its bottom edge still fits, and the last block ends a closed piece on the next.
    const [first, second] = await pages(5, { ...framed, decorationBreak: "slice" });
    expect(blocks(first!)).toHaveLength(4);
    expect(blocks(second!)).toHaveLength(1);
    expect(second!.find(isBg)!.radius).toEqual({ tl: 0, tr: 0, br: 14, bl: 14 });
  });

  it("clips its content to the inside of the border, out to the cut", async () => {
    const [first, second] = await pages(9, {
      border: "blue",
      borderWidth: 4,
      overflow: "hidden",
      decorationBreak: "slice",
    });
    const clip = (page: IRNode[]) => page.find((n): n is ClipPush => n.type === "clip-push")!;
    // A centered 4pt border's inner edge is 2pt in; at the cut there is no edge to clip at.
    expect([clip(first!).y, clip(first!).y + clip(first!).height]).toEqual([26, 296]);
    expect([clip(second!).y, clip(second!).height]).toEqual([24, 4 * 50 + 4 - 2]);
  });

  it("a border alone keeps that rule too", async () => {
    // A 22pt border: five blocks fit only below the top edge (250pt), so it splits after four.
    const [first, second] = await pages(5, {
      border: "blue",
      borderWidth: 22,
      decorationBreak: "slice",
    });
    expect(blocks(first!)).toHaveLength(4);
    expect(blocks(second!)).toHaveLength(1);
  });

  it("holds a block only an open piece has room for, without reporting it as cut off", async () => {
    // Closed, a 10pt border leaves 252pt; open at the cut, 262 - so the 257pt block fits.
    const border = await draw(
      Box({ border: "blue", borderWidth: 10, decorationBreak: "slice" }, [
        Column([block(257), block(20)]),
      ]),
    );
    const padding = await draw(
      Box({ padding: 10, decorationBreak: "slice" }, [Column([block(257), block(257)])]),
    );
    expect([border, padding].map((pages) => pages.map((p) => blocks(p).length))).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });

  it("nested, each box splits its content once, so the work grows with the depth, not doubles", async () => {
    const calls = vi.spyOn(ContainerElement.prototype, "fragment");
    let body: PDFElement = Column([block(100), block(100), block(100), block(100)]);
    for (let i = 0; i < 12; i++) {
      body = Box({ decorationBreak: "slice", ...(i % 2 ? framed : {}) }, [body]);
    }
    await draw(body);
    expect(calls.mock.calls.length).toBeLessThan(100);
    calls.mockRestore();
  });

  it("nested around content that fits and ends in a page break, each box packs it once", async () => {
    const calls = vi.spyOn(ContainerElement.prototype, "fragment");
    let body: PDFElement = Column([block(20), PageBreak()]);
    for (let i = 0; i < 6; i++) body = Box({ decorationBreak: "slice", ...framed }, [body]);
    const pages = await draw(Column([body, Text("next")]));
    expect(pages).toHaveLength(2);
    expect(calls.mock.calls.length).toBeLessThan(20);
    calls.mockRestore();
  });

  it("a Flow inside, which has no height of its own, still gets the room down to the cut", async () => {
    const flow = () => Flow({ template: () => Region() }, [block(257), block(20)]);
    const border = await draw(
      Box({ border: "blue", borderWidth: 10, decorationBreak: "slice" }, [flow()]),
    );
    const padding = await draw(Box({ padding: 10, decorationBreak: "slice" }, [flow()]));
    expect([border, padding].map((pages) => pages.map((p) => blocks(p).length))).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });

  it("nested around a Flow that fits, each box lays the Flow out once", async () => {
    const calls = vi.spyOn(FlowElement.prototype, "fragment");
    let body: PDFElement = Flow({ template: () => Region() }, [block(20)]);
    for (let i = 0; i < 8; i++) {
      body = Box({ border: "blue", borderWidth: 1, padding: 1, decorationBreak: "slice" }, [body]);
    }
    await draw(Column([body, block(260)]));
    expect(calls.mock.calls.length).toBeLessThan(20);
    calls.mockRestore();
  });

  it("changes nothing for a box that does not split", async () => {
    const [clone] = await pages(2, framed);
    const [slice] = await pages(2, { ...framed, decorationBreak: "slice" });
    expect(slice).toEqual(clone);
  });
});

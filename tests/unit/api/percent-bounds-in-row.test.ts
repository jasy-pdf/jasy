import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Expanded,
  Image,
  Page,
  Row,
  SizedBox,
  Spacer,
  Text,
  renderToBytes,
} from "../../../src/lib/api/index.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import type { Rect } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";

// A `%` min or max resolves against the stack it sits in, as CSS's `min-width: 50%` on a flex item does:
// down a Column that is the width, across a Row the line. It bounds the child; it does not size it.

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const LONG = "a long line of text that is clearly wider than a quarter of the page";

const rects = async (body: PDFElement) => {
  const [page] = await drawnNodes(() => renderToBytes(Document([Page([body])])));
  return page.filter((n): n is Rect => n.type === "rect");
};
const widthOf = async (body: PDFElement) => (await rects(body))[0].width;
const CONTENT = await widthOf(Box({ bg: "red" }, [Text("x")]));

describe("a percentage min or max across a Row", () => {
  it("a max caps the child at its share of the Row", async () => {
    const box = () => Box({ maxWidth: "25%", bg: "red" }, [Text(LONG)]);
    expect(await widthOf(Row([box()]))).toBeCloseTo(CONTENT * 0.25, 6);
  });

  it("a max leaves a narrower child its own size", async () => {
    const short = await widthOf(Row([Box({ bg: "red" }, [Text("hi")])]));
    expect(await widthOf(Row([Box({ maxWidth: "25%", bg: "red" }, [Text("hi")])]))).toBe(short);
  });

  it("a min widens the child to its share of the Row", async () => {
    const box = Box({ minWidth: "50%", bg: "red" }, [Text("hi")]);
    expect(await widthOf(Row([box]))).toBeCloseTo(CONTENT * 0.5, 6);
  });

  it("resolves against the Row minus its gaps, as a `%` width does", async () => {
    const box = () => Box({ minWidth: "50%", bg: "red" }, [Text("hi")]);
    const [a, b] = await rects(Row({ gap: 20 }, [box(), box()]));
    expect(a.width).toBeCloseTo((CONTENT - 20) * 0.5, 6);
    expect(b.x - (a.x + a.width)).toBeCloseTo(20, 6);
  });

  it("is the same answer a Column gives", async () => {
    const box = () => Box({ maxWidth: "25%", bg: "red" }, [Text(LONG)]);
    expect(await widthOf(Row([box()]))).toBeCloseTo(await widthOf(Column([box()])), 6);
  });

  it("a min outranks a max, as in CSS", async () => {
    const box = Box({ minWidth: "50%", maxWidth: "25%", bg: "red" }, [Text("hi")]);
    expect(await widthOf(Row([box]))).toBeCloseTo(CONTENT * 0.5, 6);
  });

  it("a min holds against a sibling that makes the Row shrink", async () => {
    const box = Box({ minWidth: "50%", bg: "red" }, [Text("hi")]);
    const sibling = Box({ bg: "blue" }, [Text(LONG + " " + LONG)]);
    const [a, b] = await rects(Row([box, sibling]));
    expect(a.width).toBeCloseTo(CONTENT * 0.5, 6);
    // The sibling gives up what the min holds, so the Row still fits.
    expect(b.x + b.width - a.x).toBeCloseTo(CONTENT, 6);
  });

  it("a wrapping Row breaks its lines by the bounded size", async () => {
    const box = () => Box({ minWidth: "60%", bg: "red" }, [Text("hi")]);
    const [a, b] = await rects(Row({ wrap: true }, [box(), box()]));
    expect(b.y).toBeGreaterThan(a.y);
    expect(b.x).toBeCloseTo(a.x, 6);
  });

  it("bounds an Expanded child's share", async () => {
    const capped = Expanded(Box({ maxWidth: "25%", bg: "red" }, [Text("hi")]));
    expect(await widthOf(Row([capped]))).toBeCloseTo(CONTENT * 0.25, 6);
    const floored = Expanded(Box({ minWidth: "50%", bg: "red" }, [Text("hi")]));
    const [a] = await rects(
      Row([floored, Expanded({ flex: 9 }, Box({ bg: "blue" }, [Text("x")]))]),
    );
    expect(a.width).toBeCloseTo(CONTENT * 0.5, 6);
  });

  it("a min above 100% counts once", async () => {
    const box = Box({ minWidth: "150%", bg: "red" }, [Text("hi")]);
    expect(await widthOf(Row([box]))).toBeCloseTo(CONTENT * 1.5, 6);
    const grown = Expanded(Box({ minWidth: "150%", bg: "red" }, [Text("hi")]));
    expect(await widthOf(Row([grown]))).toBeCloseTo(CONTENT * 1.5, 6);
  });

  it("a wrapping Row breaks by an Expanded child's bound too", async () => {
    const cell = (min: `${number}%`) => Expanded(Box({ minWidth: min, bg: "red" }, [Text("hi")]));
    const [a, b] = await rects(Row({ wrap: true }, [cell("60%"), cell("60%")]));
    expect(b.y).toBeGreaterThan(a.y);
    const [c, d] = await rects(Row({ wrap: true, gap: 10 }, [cell("50%"), cell("50%")]));
    expect(d.y).toBeCloseTo(c.y, 6);
  });

  it("a stack holding a Spacer still grows into its share", async () => {
    const dot = () => Box({ width: 10, height: 10, bg: "red" }, []);
    const [first, last] = await rects(Row([Row({ maxWidth: "100%" }, [dot(), Spacer(), dot()])]));
    expect(last.x + last.width - first.x).toBeCloseTo(CONTENT, 6);
  });

  it("a wrapping Row counts an Expanded child at its floor, not below it", async () => {
    // A word wider than half the Row holds each child open, whatever its `%` max says.
    const word = "W".repeat(30);
    const cell = () =>
      Expanded({ flexBasis: "60%" }, Box({ maxWidth: "25%", bg: "red" }, [Text(word)]));
    const [a, b] = await rects(Row({ wrap: true }, [cell(), cell()]));
    expect(a.width).toBeGreaterThan(CONTENT / 2);
    expect(b.y).toBeGreaterThan(a.y);
  });

  it("a shrinking Row stops an Expanded child at its `%` min", async () => {
    const grow = (min?: `${number}%`) =>
      Expanded({ flexBasis: "100%" }, Box({ minWidth: min, height: 10, bg: "red" }, []));
    const [a, b] = await rects(Row([grow("75%"), grow()]));
    expect(a.width).toBeCloseTo(CONTENT * 0.75, 6);
    expect(b.width).toBeCloseTo(CONTENT * 0.25, 6);
  });

  it("bounds an Image too", async () => {
    const [page] = await drawnNodes(() =>
      renderToBytes(Document([Page([Row([Image(PNG, { width: 400, maxWidth: "25%" })])])])),
    );
    const image = page.find((n) => n.type === "image")!;
    expect(image.width).toBeCloseTo(CONTENT * 0.25, 6);
  });
});

describe("a percentage min or max down a Column", () => {
  it("a min height resolves against a Column of bounded height", async () => {
    const box = Box({ minHeight: "50%", bg: "red" }, [Text("hi")]);
    expect((await rects(Column({ height: 400 }, [box])))[0].height).toBeCloseTo(200, 6);
  });
});

describe("a percentage min outside a flex line", () => {
  it("still pushes past a parent's fixed size, as a point min does", async () => {
    const inner = Box({ minWidth: "150%", height: 10, bg: "red" }, []);
    expect(await widthOf(Column([SizedBox({ width: 100 }, inner)]))).toBeCloseTo(150, 6);
  });
});

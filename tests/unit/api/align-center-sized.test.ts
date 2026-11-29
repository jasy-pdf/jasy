import { describe, it, expect } from "vitest";
import {
  Align,
  Box,
  Center,
  Column,
  Divider,
  Document,
  Page,
  Row,
  SizedBox,
  Text,
  VerticalDivider,
  renderPdf,
} from "../../../src/lib/api/index.ts";
import type { LayoutContext, PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import { BoxConstraints } from "../../../src/lib/layout/box-constraints.ts";
import { testMetrics } from "../support/metrics.ts";
import type { IRNode, Line, Rect, TextRun } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";

// #108: Align, Center, SizedBox, VerticalDivider - small factories built from Row, Spacers, Box and a
// rule. The page body runs from (40, 40) to (555.28, 801.89).

const drawn = async (...children: PDFElement[]): Promise<IRNode[]> =>
  (await drawnNodes(() => renderPdf(Document([Page({ margin: 40 }, children)]))))[0]!;

const text = (nodes: IRNode[], t: string) =>
  nodes.find((n): n is TextRun => n.type === "text" && n.text === t)!;
const red = () => Box({ width: 30, height: 20, bg: "#ff0000" }, []);
const redRect = (nodes: IRNode[]) =>
  nodes.find((n): n is Rect => n.type === "rect" && n.fill !== undefined)!;

describe("Align", () => {
  it("h places the child along the line, as wide as its content", async () => {
    const x = async (h: "start" | "center" | "end") =>
      redRect(await drawn(Column([Align({ h }, red())]))).x;
    expect(await x("start")).toBe(40);
    expect(await x("center")).toBeCloseTo(40 + (515.28 - 30) / 2, 9);
    expect(await x("end")).toBeCloseTo(555.28 - 30, 9);
  });

  it("h moves a Text too, which on its own fills the line", async () => {
    const plain = text(await drawn(Column([Text("Page 1")])), "Page 1").x;
    const end = text(await drawn(Column([Align({ h: "end" }, Text("Page 1"))])), "Page 1").x;
    expect(plain).toBe(40);
    expect(end).toBeGreaterThan(500);
  });

  it("without v it takes no space: the next sibling follows right after", async () => {
    const after = async (el: PDFElement) =>
      text(await drawn(Column([Text("above"), el, Text("below")])), "below").y;
    expect(await after(Align({ h: "center" }, Text("x")))).toBe(await after(Text("x")));
  });

  it("v puts the child at the end of a sized box", async () => {
    const r = redRect(await drawn(Box({ height: 200 }, [Align({ v: "end" }, red())])));
    expect(r.y).toBeCloseTo(40 + 200 - 20, 9);
    expect(r.x).toBe(40); // h left out: left alone
  });
});

describe("Center", () => {
  it("centers in a sized box on both axes", async () => {
    const r = redRect(await drawn(Box({ width: 300, height: 200 }, [Center(red())])));
    expect(r.x).toBeCloseTo(40 + (300 - 30) / 2, 9);
    expect(r.y).toBeCloseTo(40 + (200 - 20) / 2, 9);
  });

  it("in a Column it takes the space its siblings leave, as a Spacer does", async () => {
    const nodes = await drawn(Column([Text("title"), Center(red()), Text("foot")]));
    expect(text(nodes, "foot").y).toBeGreaterThan(780);
  });
});

describe("SizedBox", () => {
  it("empty, it holds its space and draws nothing", async () => {
    const nodes = await drawn(Column([Text("a"), SizedBox({ height: 24 }), Text("b")]));
    const plain = await drawn(Column([Text("a"), Text("b")]));
    expect(text(nodes, "b").y - text(plain, "b").y).toBeCloseTo(24, 9);
    expect(nodes.some((n) => n.type === "rect" && (n.fill || n.strokeWidth > 0))).toBe(false);
  });

  it("sizes its child", async () => {
    const r = redRect(
      await drawn(Row([SizedBox({ width: 100, height: 50 }, Box({ bg: "#ff0000" }, []))])),
    );
    expect(r).toMatchObject({ width: 100, height: 50 });
  });
});

describe("SizedBox forces its size, as Flutter's does", () => {
  it("a child's own smaller size gives way on both axes", async () => {
    const r = redRect(
      await drawn(
        Column([
          SizedBox({ width: 100, height: 50 }, Box({ width: 30, height: 20, bg: "#ff0000" }, [])),
        ]),
      ),
    );
    expect(r).toMatchObject({ x: 40, y: 40, width: 100, height: 50 });
  });

  it("an axis it leaves open is the child's", async () => {
    const r = redRect(
      await drawn(
        Column([SizedBox({ width: 100 }, Box({ width: 30, height: 20, bg: "#ff0000" }, []))]),
      ),
    );
    expect(r).toMatchObject({ width: 100, height: 20 });
  });

  it("takes a percentage of the offered box", async () => {
    const r = redRect(
      await drawn(Column([SizedBox({ width: "50%", height: 10 }, Box({ bg: "#ff0000" }, []))])),
    );
    expect(r.width).toBeCloseTo(515.28 / 2, 9);
  });

  it("with its height left to the child, it splits across pages as the child does", async () => {
    const pages = await drawnNodes(() =>
      renderPdf(
        Document([
          Page({ margin: 40 }, [
            SizedBox(
              { width: 200 },
              Column(Array.from({ length: 90 }, (_, i) => Text(`line ${i}`))),
            ),
          ]),
        ]),
      ),
    );
    expect(pages.length).toBeGreaterThan(1);
    // Every line once, in order: nothing dropped or repeated at the break.
    const lines = pages.flat().flatMap((n) => (n.type === "text" ? [n.text] : []));
    expect(lines).toEqual(Array.from({ length: 90 }, (_, i) => `line ${i}`));
  });

  it("keeps its child's page breaks, as any wrapper does", async () => {
    const pages = async (...body: PDFElement[]) =>
      (await drawnNodes(() => renderPdf(Document([Page({ margin: 40 }, body)])))).map((page) =>
        page.flatMap((n) => (n.type === "text" ? [n.text] : [])),
      );
    const before = SizedBox({ height: 30 }, Column({ breakBefore: true }, [Text("b")]));
    expect(await pages(Text("a"), before)).toEqual([["a"], ["b"]]);
    const after = SizedBox({ width: 200 }, Column({ breakAfter: true }, [Text("a")]));
    expect(await pages(after, Text("b"))).toEqual([["a"], ["b"]]);
  });
});

describe("VerticalDivider", () => {
  const row = (...mid: PDFElement[]) => Row([Text("a\nb\nc"), ...mid, Text("x")]);

  it("runs down the full height of its Row, centered in its margin", async () => {
    const nodes = await drawn(row(VerticalDivider()));
    const line = nodes.find((n): n is Line => n.type === "line")!;
    const a = text(nodes, "a");
    const x = text(nodes, "x");
    expect(line.x1).toBe(line.x2);
    expect(line.y1).toBe(40);
    expect(line.y2).toBeGreaterThan(text(nodes, "c").y); // past the last line
    expect(x.x - line.x1).toBeCloseTo(6, 9); // 6 after it
    expect(line.x1).toBeGreaterThan(a.x);
  });

  it("never makes the Row taller", async () => {
    const below = async (...mid: PDFElement[]) =>
      text(await drawn(Column([row(...mid), Text("below")])), "below").y;
    expect(await below(VerticalDivider())).toBe(await below());
  });

  it("the margin's top and bottom indent it", async () => {
    const line = (await drawn(row(VerticalDivider({ margin: { x: 6, y: 4 } })))).find(
      (n): n is Line => n.type === "line",
    )!;
    expect(line.y1).toBe(44);
  });
});

describe("the rule honors the size it is given", () => {
  it("tight constraints win over its margin-sized extent", async () => {
    const ctx = { metrics: testMetrics(), pageConfig: {} } as LayoutContext;
    const tight = BoxConstraints.tight(100, 30);
    expect(Divider().measure(tight, ctx)).toEqual({ width: 100, height: 30 });
    expect(VerticalDivider().measure(tight, ctx)).toEqual({ width: 100, height: 30 });
    // Loose, it keeps its margin: 12 tall across a width, 12 wide down a height.
    expect(Divider().measure(BoxConstraints.loose(100, 30), ctx)).toEqual({
      width: 100,
      height: 12,
    });
    expect(VerticalDivider().measure(BoxConstraints.loose(100, 30), ctx)).toEqual({
      width: 12,
      height: 30,
    });
  });
});

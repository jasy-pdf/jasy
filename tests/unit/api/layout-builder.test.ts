import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Expanded,
  LayoutBuilder,
  Padding,
  Page,
  PageBreak,
  Row,
  Text,
  renderPdf,
} from "../../../src/lib/api/index.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import type { TextRun } from "../../../src/lib/ir/display-list.ts";
import type { LayoutContext } from "../../../src/lib/elements/pdf-element.ts";
import { BoxConstraints } from "../../../src/lib/layout/box-constraints.ts";
import { packChildren } from "../../../src/lib/layout/fragmentation.ts";
import { drawnNodes } from "../support/drawn.ts";
import { testMetrics } from "../support/metrics.ts";

// #152: LayoutBuilder builds from the width it is offered, during layout. The page body is 515.28 wide.

const texts = async (...body: PDFElement[]) =>
  (await drawnNodes(() => renderPdf(Document([Page({ margin: 40 }, body)]))))
    .flat()
    .flatMap((n) => (n.type === "text" ? [(n as TextRun).text] : []));

/** The widths the builder was asked with, and a text naming the last one. */
const spy = () => {
  const widths: number[] = [];
  const el = LayoutBuilder(({ width }) => {
    widths.push(width);
    return Text(width > 300 ? "wide" : "narrow");
  });
  return { widths, el };
};

describe("LayoutBuilder", () => {
  it("is told the width its parent offers", async () => {
    const page = spy();
    await texts(page.el);
    expect(page.widths.at(-1)).toBeCloseTo(515.28, 9);

    const box = spy();
    await texts(Box({ width: 200, border: "black", borderWidth: 1 }, [box.el]));
    expect(box.widths.at(-1)).toBe(198); // inside the border

    const cell = spy();
    await texts(Row([Expanded(cell.el), Expanded(Text("other"))]));
    expect(cell.widths.at(-1)).toBeCloseTo(515.28 / 2, 9);
  });

  it("builds different content for a different width", async () => {
    expect(await texts(spy().el)).toEqual(["wide"]);
    expect(await texts(Box({ width: 200 }, [spy().el]))).toEqual(["narrow"]);
  });

  it("is told Infinity where nothing limits the width", async () => {
    const free = spy();
    await texts(Row([free.el]));
    expect(free.widths).toContain(Infinity);
  });

  it("is built once per width, not once per measure", async () => {
    const once = spy();
    await texts(Column([Text("a"), once.el, Text("b")]));
    expect(new Set(once.widths).size).toBe(1);
    expect(once.widths.length).toBeLessThanOrEqual(2); // pagination, then the drawn page
  });

  it("splits across pages as what it built does", async () => {
    const lines = await texts(
      LayoutBuilder(() => Column(Array.from({ length: 90 }, (_, i) => Text(`line ${i}`)))),
    );
    expect(lines).toEqual(Array.from({ length: 90 }, (_, i) => `line ${i}`));
  });

  describe("the page breaks in what it built take effect, as they do without it", () => {
    const pages = async (...body: PDFElement[]) =>
      (await drawnNodes(() => renderPdf(Document([Page({ margin: 40 }, body)])))).map((page) =>
        page.flatMap((n) => (n.type === "text" ? [(n as TextRun).text] : [])),
      );

    it("breakBefore on the built root", async () => {
      expect(
        await pages(
          Text("a"),
          LayoutBuilder(() => Column({ breakBefore: true }, [Text("b")])),
        ),
      ).toEqual([["a"], ["b"]]);
    });

    it("breakAfter on the built root", async () => {
      expect(
        await pages(
          LayoutBuilder(() => Column({ breakAfter: true }, [Text("a")])),
          Text("b"),
        ),
      ).toEqual([["a"], ["b"]]);
    });

    it("a PageBreak inside, also one level down", async () => {
      const built = () => Column([Text("a"), PageBreak(), Text("b")]);
      expect(await pages(LayoutBuilder(built))).toEqual([["a"], ["b"]]);
      expect(await pages(Column([LayoutBuilder(built), Text("c")]))).toEqual([["a"], ["b", "c"]]);
    });

    it("a bare PageBreak it returns", async () => {
      expect(
        await pages(
          Text("a"),
          LayoutBuilder(() => PageBreak()),
          Text("b"),
        ),
      ).toEqual([["a"], ["b"]]);
    });

    it("a breakBefore at the top of the page makes no empty page", async () => {
      expect(await pages(LayoutBuilder(() => Column({ breakBefore: true }, [Text("a")])))).toEqual([
        ["a"],
      ]);
    });

    describe("a packer asks for the breaks of what is built at ITS width", () => {
      // A Flow hands content to regions of different widths. Here: break only when narrow.
      const ctx = { metrics: testMetrics() } as LayoutContext;
      const narrowBreaks = () =>
        LayoutBuilder(({ width }) => Column({ breakBefore: width < 200 }, [Text("b")]));
      const at = (width: number) => BoxConstraints.loose(width, Infinity);

      it("built last at another width", () => {
        const built = narrowBreaks();
        built.measure(at(300), ctx);
        const packed = packChildren([Text("a"), built], 1000, 100, ctx);
        expect(packed.remainder).toEqual([built]);
        expect(packed.forceBreak).toBe(true);
      });

      it("its size at this width remembered, but built since at another", () => {
        const built = narrowBreaks();
        built.measure(at(100), ctx);
        built.measure(at(300), ctx);
        const packed = packChildren([Text("a"), built], 1000, 100, ctx);
        expect(packed.remainder).toEqual([built]);
      });

      it("inside a Padding wider than the region, at the width 0 it is laid out at", () => {
        const built = Padding(
          { left: 60, right: 60 },
          LayoutBuilder(({ width }) => Column({ breakBefore: width < 0 }, [Text("b")])),
        );
        expect(packChildren([Text("a"), built], 1000, 100, ctx).remainder).toEqual([]);
      });

      it("and no break where it is wide", () => {
        const built = narrowBreaks();
        built.measure(at(100), ctx);
        const packed = packChildren([Text("a"), built], 1000, 300, ctx);
        expect(packed.remainder).toEqual([]);
      });
    });
  });
});

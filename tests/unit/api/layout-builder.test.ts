import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Expanded,
  LayoutBuilder,
  Page,
  Row,
  Text,
  renderPdf,
} from "../../../src/lib/api/index.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import type { TextRun } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";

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
});

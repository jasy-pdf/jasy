import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Image,
  Page,
  Row,
  Text,
  measure,
  measurePageBody,
  renderPdf,
  renderToBytes,
} from "../../../src/lib/api/index.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import type { Rect, TextRun } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";
import { pngFile } from "../support/image-file.ts";

// #98: `measure` - the size an element takes in the space offered, without rendering, with the same
// setup a render uses.

const font = new Uint8Array(
  readFileSync(new URL("../../fixtures/fonts/dejavu-subset.ttf", import.meta.url)),
);
const LONG = "A note long enough to wrap onto several lines when it is offered a narrow width.";

/** The drawn box of a Box with a background, rendered in a Row (so it keeps its own width). */
const drawnBox = async (el: PDFElement, doc = (b: PDFElement) => Document([Page([Row([b])])])) =>
  (await drawnNodes(() => renderPdf(doc(el))))[0]!.find(
    (n): n is Rect => n.type === "rect" && n.fill !== undefined,
  )!;

describe("measure", () => {
  it("is the size the element is drawn at", async () => {
    const box = () => Box({ bg: "#eeeeee", padding: 10 }, [Text("Invoice 2026-0142")]);
    const drawn = await drawnBox(box());
    expect(await measure(box())).toEqual({ width: drawn.width, height: drawn.height });
  });

  it("without a width a text is one line; with one it wraps inside it", async () => {
    const line = await measure(Text(LONG));
    const narrow = await measure(Text(LONG), { width: 120 });
    expect(narrow.width).toBeLessThanOrEqual(120);
    expect(narrow.height).toBeGreaterThan(line.height * 3);
    expect(line.width).toBeGreaterThan(300);
  });

  it("a height offered caps the element as a parent would", async () => {
    expect((await measure(Box({ bg: "#eee" }, []), { width: 200, height: 50 })).height).toBe(50);
  });

  it("takes the document's text defaults", async () => {
    const plain = await measure(Text("Total"));
    const big = await measure(Text("Total"), { document: Document({ size: 24 }, []) });
    expect(big.height / plain.height).toBeCloseTo(2, 5);
  });

  it("takes the document's fonts, and measures them as they are drawn", async () => {
    const doc = Document([]);
    doc.addFont("Deja", font);
    const text = () => Text("Hamburg", { font: "Deja" });
    const measured = await measure(text(), { document: doc });
    expect(measured.width).not.toBe((await measure(Text("Hamburg"))).width);

    const withFont = Document([Page([Row([Box({ bg: "#eee" }, [text()])])])]);
    withFont.addFont("Deja", font);
    const drawn = (await drawnNodes(() => renderPdf(withFont)))[0]!.find(
      (n): n is Rect => n.type === "rect" && n.fill !== undefined,
    )!;
    expect(measured.width).toBe(drawn.width);
  });

  it("takes fonts passed in, as renderPdf does", async () => {
    const viaDoc = Document([]);
    viaDoc.addFont("Deja", font);
    const text = () => Text("Hamburg", { font: "Deja" });
    expect(await measure(text(), { fonts: { Deja: font } })).toEqual(
      await measure(text(), { document: viaDoc }),
    );
  });

  it("kerns like a render, unless told not to", async () => {
    const kerned = await measure(Text("AVATAR Wave", { size: 40 }));
    const plain = await measure(Text("AVATAR Wave", { size: 40 }), { kerning: false });
    expect(kerned.width).toBeLessThan(plain.width);
  });

  it("knows a width-only image's height, even one that must be loaded first", async () => {
    expect(await measure(Image(pngFile(), { width: 100 }))).toEqual({ width: 100, height: 100 });
    // A URL is read only when it is needed - measure loads it, as a render does.
    const url = `data:image/png;base64,${readFileSync(pngFile()).toString("base64")}`;
    expect(await measure(Image(url, { width: 100 }))).toEqual({ width: 100, height: 100 });
  });

  it("leaves the element free to be placed: the document renders as if never measured", async () => {
    const make = () => {
      const t = Text(LONG);
      return { t, doc: Document([Page([Column([Text("before"), t])])]) };
    };
    const a = make();
    await measure(a.t, { width: 120 });
    const b = make();
    expect(await renderToBytes(a.doc)).toEqual(await renderToBytes(b.doc));
    const runs = (await drawnNodes(() => renderPdf(make().doc)))[0]!.filter(
      (n): n is TextRun => n.type === "text",
    );
    expect(runs.length).toBeGreaterThan(1);
  });
});

describe("measurePageBody - a binding's measure, from a document descriptor", () => {
  const text = (t: string) => ({ type: "text", props: {}, children: [t] });

  it("measures the body, not the page's header or footer", async () => {
    const root = {
      type: "document",
      props: {},
      children: [
        {
          type: "page",
          props: {},
          children: [
            { type: "page-header", props: {}, children: [text("Header")] },
            text("Body"),
            { type: "page-footer", props: {}, children: [text("Footer")] },
          ],
        },
      ],
    };
    expect(await measurePageBody(root)).toEqual(await measure(Text("Body")));
  });

  it("several children stack as the page stacks them, with its gap", async () => {
    const page = (props: object) => ({
      type: "document",
      props: {},
      children: [{ type: "page", props, children: [text("a"), text("b")] }],
    });
    const plain = await measurePageBody(page({}));
    const spaced = await measurePageBody(page({ gap: 10 }));
    expect(spaced.height - plain.height).toBeCloseTo(10, 9);
  });
});

import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import * as pdf from "@jasy/pdf";
import type { Component } from "svelte";
import { measure, renderToPdf, renderToPdfString, toDocumentDescriptor } from "../src/index.ts";
import Bands from "./fixtures/Bands.jasy.svelte";
import BuilderInFlow from "./fixtures/BuilderInFlow.jasy.svelte";
import Continued from "./fixtures/Continued.jasy.svelte";
import Fields from "./fixtures/Fields.jasy.svelte";
import FlowContext from "./fixtures/FlowContext.jasy.svelte";
import FlowPlain from "./fixtures/FlowPlain.jasy.svelte";
import FlowThrows from "./fixtures/FlowThrows.jasy.svelte";
import Flowing from "./fixtures/Flowing.jasy.svelte";
import Footer from "./fixtures/Footer.jasy.svelte";
import Graphics from "./fixtures/Graphics.jasy.svelte";
import Layout from "./fixtures/Layout.jasy.svelte";
import Loose from "./fixtures/Loose.jasy.svelte";
import Navigation from "./fixtures/Navigation.jasy.svelte";
import Note from "./fixtures/Note.jasy.svelte";
import Placing from "./fixtures/Placing.jasy.svelte";
import Reactive from "./fixtures/Reactive.jasy.svelte";
import Responsive from "./fixtures/Responsive.jasy.svelte";
import Sections from "./fixtures/Sections.jasy.svelte";
import Spanned from "./fixtures/Spanned.jasy.svelte";
import Tables from "./fixtures/Tables.jasy.svelte";
import TextCascade from "./fixtures/TextCascade.jasy.svelte";
import Throws from "./fixtures/Throws.jasy.svelte";

// The oracle is the TypeScript API: the same document written in Svelte must give the same bytes.

const SIZE = { width: 300, height: 260 };
const tsDoc = (content: pdf.PDFElement[], page: pdf.PageOptions = {}) =>
  pdf.Document([pdf.Page({ size: SIZE, margin: 20, ...page }, content)]);

async function same<C extends Component<any>>(
  ts: pdf.JasyDocument,
  component: C,
  props?: Record<string, unknown>,
) {
  const a = await pdf.renderToBytes(ts);
  const b = await renderToPdf(component, { props } as never);
  expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true);
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="teal"/></svg>`;
const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => `${i + 1}. A line of content that flows on.`);

describe("a Svelte component draws what the TypeScript API draws", () => {
  it("text, spans and the text cascade", async () => {
    await same(
      pdf.Document({ size: 13, color: "#222" }, [
        pdf.Page({ size: SIZE, margin: 20 }, [
          pdf.Text("Total: 3", { bold: true }),
          pdf.Text([pdf.span("Hello "), pdf.span("world", { color: "red", underline: true })]),
          pdf.DefaultTextStyle({ italic: true }, [pdf.Paragraph("Inherits italic.")]),
        ]),
      ]),
      TextCascade,
      { n: 3 },
    );
  });

  it("layout: rows, boxes, padding, flex, spacer, divider", async () => {
    await same(
      tsDoc([
        pdf.Row({ gap: 8 }, [
          pdf.Expanded({ flex: 2 }, pdf.Box({ bg: "#eef", padding: 6 }, [pdf.Text("wide")])),
          pdf.Spacer(),
          pdf.Box({ width: "30%", border: "#333", radius: 4 }, [pdf.Text("box")]),
        ]),
        pdf.Divider({ color: "#ccc" }),
        pdf.Padding({ left: 10 }, pdf.Text("indented")),
        pdf.Column({ gap: 4, align: "center" }, [pdf.Text("a"), pdf.Text("b")]),
      ]),
      Layout,
    );
  });

  it("Align, Center, SizedBox, VerticalDivider", async () => {
    await same(
      tsDoc([
        pdf.Align({ h: "end" }, pdf.Text("right")),
        pdf.Row([pdf.Text("a"), pdf.VerticalDivider({ color: "#ccc" }), pdf.Text("b")]),
        pdf.SizedBox({ height: 12 }),
        pdf.Box({ height: 80 }, [pdf.Center(pdf.Text("middle"))]),
        pdf.SizedBox({ width: 60, height: 20 }, pdf.Box({ bg: "#abc" }, [])),
      ]),
      Placing,
    );
  });

  it("header and footer snippets, page numbers, page break, keep-together", async () => {
    await same(
      tsDoc(
        [pdf.Text("one"), pdf.PageBreak(), pdf.keepTogether([pdf.Text("two"), pdf.Text("three")])],
        {
          header: pdf.Text("Report", { bold: true }),
          footer: pdf.Row([
            pdf.PageNumber({ size: 8 }),
            pdf.Text(" / "),
            pdf.PageCount({ size: 8 }),
          ]),
        },
      ),
      Bands,
    );
  });

  it("table with a repeating header row", async () => {
    await same(
      tsDoc([
        pdf.Table({ columns: ["auto", "1fr"], cellBorder: "#ccc", header: ["Item", "Qty"] }, [
          ["Pen", "3"],
          [pdf.Text("Ink", { bold: true }), "1"],
        ]),
      ]),
      Tables,
    );
  });

  it("positioned, rotated, navigation", async () => {
    await same(
      tsDoc([
        pdf.Box({ relative: true, padding: 12 }, [
          pdf.Text("body"),
          pdf.Positioned({ top: -6, right: -6, zIndex: 1 }, pdf.Text("NEW", { size: 8 })),
        ]),
        pdf.Rotated({ angle: -12 }, pdf.Text("PAID")),
        pdf.RotatedBox({ turns: 1 }, pdf.Text("side")),
        pdf.Bookmark({ title: "Start" }, pdf.Anchor({ name: "start" }, pdf.Text("Start"))),
        pdf.Link({ href: "https://jasy.dev" }, pdf.Text("jasy.dev")),
        pdf.Link({ to: "start" }, pdf.Text("back")),
      ]),
      Navigation,
    );
  });

  it("image, svg and canvas", async () => {
    const paint: pdf.CanvasPaint = (p, size) => p.rect(0, 0, size.width, size.height).fill("teal");
    const png = new Uint8Array(readFileSync(new URL("./fixtures/logo.png", import.meta.url)));
    await same(
      tsDoc([
        pdf.Image(png, { width: 30, height: 60, fit: "contain", align: "end" }),
        pdf.Svg(SVG, { width: 40 }),
        pdf.Canvas({ width: 50, height: 20 }, paint),
      ]),
      Graphics,
      { png, svg: SVG, paint },
    );
  });

  it("form fields, labels written as children, `on...` props kept as props", async () => {
    await same(
      tsDoc([
        pdf.TextField({ name: "email", width: 160 }),
        pdf.Checkbox({ name: "terms", label: "I agree to 2 terms", onValue: "On" }),
        pdf.RadioGroup({ name: "size" }, [
          { value: "S", label: "S" },
          { value: "M", label: "Medium" },
        ]),
        pdf.Dropdown({ name: "country" }, ["DE", { value: "AT", label: "Austria" }]),
        pdf.ListBox({ name: "tags", height: 40 }, ["a", "b"]),
        pdf.PushButton({ name: "reset", label: "Reset", action: "reset" }),
        pdf.SignatureField({ name: "sig", label: "Signature" }),
      ]),
      Fields,
    );
  });
});

describe("Svelte itself works inside a document", () => {
  it("$state, $derived, context and keyed each blocks", async () => {
    await same(
      tsDoc([pdf.Text("Order", { size: 18, color: "#1450aa" }), pdf.Text("PEN"), pdf.Text("INK")]),
      Reactive,
      { items: ["Pen", "Ink"] },
    );
  });

  it("an error thrown in a component rejects the render", async () => {
    await expect(renderToPdf(Throws)).rejects.toThrow("no data");
  });

  it("a component without a <Document> is refused by name", async () => {
    await expect(renderToPdf(Loose)).rejects.toThrow("must render a <Document>");
  });

  it("renders to the raw PDF string and to a serializable descriptor", async () => {
    expect((await renderToPdfString(TextCascade, { props: { n: 1 } })).startsWith("%PDF-")).toBe(
      true,
    );
    const descriptor = toDocumentDescriptor(TextCascade, { n: 1 });
    expect(JSON.parse(JSON.stringify(descriptor))).toEqual({
      type: "document",
      props: { size: 13, color: "#222" },
      children: [
        {
          type: "page",
          props: { size: SIZE, margin: 20 },
          children: [
            { type: "text", props: { bold: true }, children: ["Total: 1"] },
            {
              type: "text",
              props: {},
              children: [
                { type: "span", props: {}, children: ["Hello "] },
                { type: "span", props: { color: "red", underline: true }, children: ["world"] },
              ],
            },
            {
              type: "default-text-style",
              props: { italic: true },
              children: [{ type: "paragraph", props: {}, children: ["Inherits italic."] }],
            },
          ],
        },
      ],
    });
  });
});

describe("<Flow> with a page snippet", () => {
  it("takes a ColumnSpan in a SplitView, as the TypeScript API does", async () => {
    await same(
      tsDoc([
        pdf.SplitView({ gap: 4 }, [
          ...lines(8).map((l) => pdf.Text(l)),
          pdf.ColumnSpan(pdf.Text("Across", { size: 16 })),
          ...lines(40).map((l) => pdf.Text(l)),
        ]),
      ]),
      Spanned,
      { lines: lines(40) },
    );
  });

  it("draws what the same Flow in TypeScript draws, page for page", async () => {
    await same(
      tsDoc([
        pdf.Flow(
          {
            gap: 4,
            template: ({ index }) =>
              pdf.Row({ gap: 12 }, [
                pdf.Expanded(pdf.Region()),
                index === 0 ? pdf.Expanded(pdf.Region()) : pdf.Region({ width: 60 }),
              ]),
          },
          [...lines(30).map((l) => pdf.Text(l)), pdf.ColumnBreak(), pdf.Text("after")],
        ),
      ]),
      Flowing,
      { lines: lines(30) },
    );
  });

  it("sees the context around it while it renders a page", async () => {
    await same(
      tsDoc([
        pdf.Flow(
          {
            template: () =>
              pdf.Row({ gap: 30 }, [pdf.Expanded(pdf.Region()), pdf.Expanded(pdf.Region())]),
          },
          lines(20).map((l) => pdf.Text(l)),
        ),
      ]),
      FlowContext,
      { lines: lines(20) },
    );
  });

  it("an error thrown in a page rejects the render", async () => {
    await expect(renderToPdf(FlowThrows)).rejects.toThrow("no data");
  });

  it("names the fix when its document was only turned into a descriptor", () => {
    const descriptor = toDocumentDescriptor(FlowPlain);
    const flow = (descriptor.children![0] as pdf.Descriptor).children![0] as pdf.Descriptor;
    expect(() => flow.props!.page({ index: 0 })).toThrow("render the document with renderToPdf");
  });
});

describe("<PageBuilder> with a children snippet", () => {
  const body = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i + 1} of the body.`);

  it("builds each page's footer like the TypeScript PageBuilder", async () => {
    await same(
      tsDoc(
        body(40).map((l) => pdf.Text(l)),
        {
          footer: pdf.PageBuilder(({ pageNumber, pageCount }) =>
            pdf.Text(`Page ${pageNumber} of ${pageCount}`, { size: 8 }),
          ),
        },
      ),
      Footer,
      { lines: body(40) },
    );
  });

  it("builds nothing where the snippet renders nothing, and sees the context around it", async () => {
    await same(
      tsDoc(
        body(40).map((l) => pdf.Text(l)),
        {
          header: pdf.PageBuilder(({ pageNumber }) =>
            pageNumber === 1 ? pdf.Column([]) : pdf.Text("continued", { color: "#1450aa" }),
          ),
        },
      ),
      Continued,
      { lines: body(40) },
    );
  });

  it("counts within each Page with SubPageNumber and SubPageCount", async () => {
    const footer = pdf.Row([
      pdf.SubPageNumber({ size: 8 }),
      pdf.Text("/"),
      pdf.SubPageCount({ size: 8 }),
    ]);
    const opts = { size: SIZE, margin: 20, footer };
    await same(
      pdf.Document([
        pdf.Page(
          opts,
          body(30).map((l) => pdf.Text(l)),
        ),
        pdf.Page(
          opts,
          body(10).map((l) => pdf.Text(l)),
        ),
      ]),
      Sections,
      { first: body(30), second: body(10) },
    );
  });

  it("inside a Flow's page, draws what that page rendered", async () => {
    await same(
      tsDoc([
        pdf.Flow(
          {
            template: ({ index }) =>
              pdf.Column({ gap: 4 }, [
                pdf.PageBuilder(({ pageNumber }) =>
                  pdf.Text(`part ${index + 1}, sheet ${pageNumber}`),
                ),
                pdf.Region(),
              ]),
          },
          body(40).map((l) => pdf.Text(l)),
        ),
      ]),
      BuilderInFlow,
      { lines: body(40) },
    );
  });
});

describe("measure", () => {
  const LONG = "A note long enough to wrap onto several lines when it is offered a narrow width.";

  it("measures a component as the engine measures the same element", async () => {
    const engine = pdf.Box({ padding: 8, bg: "#eee" }, [pdf.Text(LONG, { size: 11 })]);
    expect(await measure(Note, { props: { text: LONG }, width: 200 })).toEqual(
      await pdf.measure(engine, { width: 200 }),
    );
  });

  it("inside the <Document> props it is given: its text defaults count", async () => {
    const plain = await measure(Note, { props: { text: "Total", boxed: false } });
    const big = await measure(Note, {
      props: { text: "Total", boxed: false },
      document: { size: 24 },
    });
    expect(big.height / plain.height).toBeCloseTo(2, 5);
  });
});

describe("LayoutBuilder", () => {
  it("builds from the width it is offered, like the TypeScript LayoutBuilder", async () => {
    const pick = (width: number) => (width > 200 ? "wide" : "narrow");
    await same(
      tsDoc([
        pdf.LayoutBuilder(({ width }) => pdf.Text(pick(width))),
        pdf.Box({ width: 120 }, [pdf.LayoutBuilder(({ width }) => pdf.Text(pick(width)))]),
      ]),
      Responsive,
    );
  });
});

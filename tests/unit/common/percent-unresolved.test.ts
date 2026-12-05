import { describe, it, expect, vi, afterEach } from "vitest";
import {
  Box,
  Column,
  Document,
  Expanded,
  Image,
  Padding,
  Page,
  Row,
  SizedBox,
  Text,
  renderToBytes,
  type Diagnostic,
} from "../../../src/lib/api/index.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import { RectangleElement } from "../../../src/lib/elements/rectangle-element.ts";

// A percentage resolves against the space around it. Where that space is open - a Column grows with
// its content, a Row in a Row is as wide as it needs - the percentage does nothing, as in CSS. Say so.

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const percentFindings = async (...body: PDFElement[]) => {
  const seen: Diagnostic[] = [];
  await renderToBytes(Document([Page(body)]), { onDiagnostic: (d) => seen.push(d) });
  return seen.filter((d) => d.code === "percent-unresolved");
};

afterEach(() => vi.restoreAllMocks());

describe("percent-unresolved", () => {
  it("a % height in a Column that grows with its content", async () => {
    expect(await percentFindings(Column([Box({ height: "50%" }, [Text("half")])]))).toEqual([
      expect.objectContaining({ element: "Box", text: "half", page: 1 }),
    ]);
    const [finding] = await percentFindings(Column([Box({ height: "50%" }, [Text("half")])]));
    expect(finding!.message).toMatch(/percentage height/);
  });

  it("a % width in a Row inside a Row, and % padding there", async () => {
    const [width] = await percentFindings(Row([Row([Box({ width: "50%" }, [Text("w")])])]));
    expect(width).toEqual(expect.objectContaining({ element: "Box" }));
    expect(width!.message).toMatch(/percentage width/);
    const [padding] = await percentFindings(Row([Padding("10%", Text("p"))]));
    expect(padding).toEqual(expect.objectContaining({ element: "Padding", text: "p" }));
  });

  it("every element with a % size reports it, not only a Box", async () => {
    const open = (el: PDFElement) => percentFindings(Column([el]));
    expect(await open(Column({ height: "50%" }, [Text("c")]))).toHaveLength(1);
    expect(await open(Row({ height: "50%" }, [Text("r")]))).toHaveLength(1);
    expect(await open(SizedBox({ height: "50%" }, Text("s")))).toHaveLength(1);
    expect(await open(Image(PNG, { width: 10, height: "50%" }))).toHaveLength(1);
  });

  it("not where the percentage has something to resolve against", async () => {
    expect(
      await percentFindings(
        Box({ height: "50%" }, [Text("page body")]),
        Row([Box({ width: "50%" }, [Text("bounded row")]), Expanded(Text("rest"))]),
        Row([Box({ maxWidth: "25%", minWidth: "10%" }, [Text("bounds in a row")])]),
        SizedBox({ height: 200 }, Column([Box({ height: "50%" }, [Text("sized parent")])])),
        Padding("5%", Text("padding in the page")),
      ),
    ).toEqual([]);
  });

  it("not for a `%` that a fixed size outranks", async () => {
    const both = new RectangleElement({ width: 100, widthFactor: 0.5, children: [Text("fixed")] });
    expect(await percentFindings(Row([Row([both])]))).toEqual([]);
    const bound = new RectangleElement({
      minWidth: 10,
      minWidthFactor: 0.5,
      children: [Text("min")],
    });
    expect(await percentFindings(Row([Row([bound])]))).toEqual([]);
  });

  it("is silent without a handler, as it was", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderToBytes(Document([Page([Column([Box({ height: "50%" }, [Text("x")])])])]));
    expect(warn).not.toHaveBeenCalled();
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import { PdfDocument } from "../../../src/lib/edit/document.ts";
import { readAcroForm } from "../../../src/lib/edit/acroform-reader.ts";
import { get, isDict, type PdfObject } from "../../../src/lib/edit/objects.ts";
import {
  Column,
  Document,
  Dropdown,
  ListBox,
  Page,
  PushButton,
  SignatureField,
  Text,
  TextField,
  measure,
  renderToBytes,
} from "../../../src/lib/api/index.ts";
import {
  buildAstralTtf,
  buildColorTtf,
  buildColorV1Ttf,
  buildEmojiSequenceTtf,
  buildLigatureTtf,
} from "../utils/ttf-fixture.ts";

// A field's baked face draws what the `Text` beside it draws: the inherited fallback stack for what its
// own font lacks, and color emoji from the document's emoji font - on every kind of field that shows
// text, measured the way it is drawn.

const CJK = new Uint8Array(buildAstralTtf(0x65e5)); // 日 only, advance 900
const fonts = { Cjk: CJK, Emoji: buildColorTtf(0x1f600) };
const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

/** The baked face of field `name`: its content stream and its /Resources, as written. */
function face(bytes: Uint8Array, name: string) {
  const doc = PdfDocument.load(bytes);
  const field = readAcroForm(doc)!.fields.find((f) => f.name === name)!;
  const widget = doc.getObject(field.widgets[0].num!);
  const ap = doc.resolve(get(doc.resolve(get(widget, "AP")), "N")) as PdfObject;
  const resources = doc.resolve(get(ap, "Resources"));
  const keys = (key: string) => {
    const dict = doc.resolve(get(resources, key));
    return isDict(dict) ? [...dict.map.keys()] : [];
  };
  return {
    doc,
    widget,
    content: latin1(doc.streamData(ap as never)),
    fonts: keys("Font"),
    shadings: keys("Shading"),
    states: keys("ExtGState"),
  };
}

const render = (options: object, fields: PDFElement[], extra = {}) =>
  renderToBytes(Document(options, [Page([Column(fields)])]), { fonts, ...extra });

afterEach(() => vi.unstubAllGlobals());

describe("a field face falls back across the inherited font stack", () => {
  it("draws what its font lacks in the fallback, and names both fonts", async () => {
    const missing = vi.fn();
    const bytes = await render(
      { font: ["Helvetica", "Cjk"] },
      [TextField({ name: "t", value: "A日" })],
      { onMissingGlyphs: missing },
    );
    const { content, fonts: names } = face(bytes, "t");
    expect(content).toMatch(/\(A\) Tj/);
    expect(content).toMatch(/\/F\d+ [\d.]+ Tf 1 0 0 1 [\d.]+ [\d.]+ Tm <0001> Tj/);
    expect(names).toEqual(["Helv", expect.stringMatching(/^F\d+$/)]);
    expect(missing).not.toHaveBeenCalled();
  });

  it("places the fallback piece where the first one ends", async () => {
    const bytes = await render({ font: ["Helvetica", "Cjk"] }, [
      TextField({ name: "t", value: "A日", fontSize: 10, borderWidth: 0 }),
    ]);
    const x = (re: RegExp) => Number(re.exec(face(bytes, "t").content)![1]);
    const a = x(/1 0 0 1 ([\d.]+) [\d.]+ Tm \(A\)/);
    const cjk = x(/1 0 0 1 ([\d.]+) [\d.]+ Tm <0001>/);
    expect(cjk - a).toBeCloseTo(6.67, 2); // Helvetica "A" is 667/1000 em
  });

  it("leaves a fallback nothing is drawn in out of the face and out of the file", async () => {
    const bytes = await render({ font: ["Helvetica", "Cjk"] }, [
      TextField({ name: "t", value: "AB" }),
    ]);
    expect(face(bytes, "t").fonts).toEqual(["Helv"]);
    expect(latin1(bytes)).not.toMatch(/FontFile2/);
  });

  it("wraps a multiline value by the widths it is drawn in", async () => {
    // At 10pt "日 日" is 9 + 2.78 + 9 = 20.78pt: an inner width of 21pt holds two a line, not three.
    const bytes = await render({ font: ["Helvetica", "Cjk"] }, [
      TextField({
        name: "t",
        value: "日 日 日 日",
        multiline: true,
        fontSize: 10,
        width: 27,
        height: 60,
      }),
    ]);
    const lines = [...face(bytes, "t").content.matchAll(/[\d.]+ ([\d.]+) Tm <0001> Tj/g)].map(
      (m) => m[1],
    );
    expect(lines).toHaveLength(4);
    expect(new Set(lines).size).toBe(2);
  });

  it("does it on every field that shows text", async () => {
    const bytes = await render({ font: ["Helvetica", "Cjk"] }, [
      Dropdown({ name: "combo", value: "x" }, [{ value: "x", label: "A日" }]),
      ListBox({ name: "list", height: 40 }, [{ value: "x", label: "A日" }]),
      PushButton({ name: "button", label: "A日" }),
      SignatureField({ name: "sig", label: "A日", height: 40 }),
    ]);
    for (const name of ["combo", "list", "button", "sig"]) {
      const { content, fonts: names } = face(bytes, name);
      expect(content, name).toMatch(/\(A\)/);
      expect(content, name).toMatch(/<0001> Tj/);
      expect(names, name).toHaveLength(2);
    }
  });

  it("keeps a centered caption's pieces in one line, each moved by the one before", async () => {
    const bytes = await render({ font: ["Helvetica", "Cjk"] }, [
      PushButton({ name: "button", label: "A日", fontSize: 10 }),
    ]);
    // The second piece moves by the first one's width, on the same baseline.
    expect(face(bytes, "button").content).toMatch(/\(A\) Tj \/F\d+ 10 Tf 6.67 0 Td <0001> Tj/);
  });

  it("keeps a soft hyphen only in a font that can draw the hyphen it becomes", async () => {
    // "Dash" has only "-", "Soft" only U+00AD: the soft hyphen lands in "Soft", which could not draw
    // the "-" a break there turns it into - so it is no break opportunity there.
    // Eight 日 are 72pt at 10pt, past the 54pt inside: without that opportunity the line overflows.
    const bytes = await renderToBytes(
      Document({ font: ["Dash", "Soft", "Cjk"] }, [
        Page([
          Column([
            TextField({
              name: "t",
              value: "日日日日\u00ad日日日日",
              multiline: true,
              fontSize: 10,
              width: 60,
              height: 60,
            }),
          ]),
        ]),
      ]),
      { fonts: { ...fonts, Dash: buildAstralTtf(0x2d, 333), Soft: buildAstralTtf(0xad, 333) } },
    );
    expect(face(bytes, "t").content).not.toMatch(/<0000>/); // no .notdef drawn for the hyphen
  });

  it("drops a single line's soft hyphen before picking fonts, so it never cuts a ligature", async () => {
    // "Lig" ligates AB but lacks U+00AD, which "Soft" has: removed first, AB stays one shaped run.
    const bytes = await renderToBytes(
      Document({ font: ["Lig", "Soft"] }, [
        Page([Column([TextField({ name: "t", value: "A\u00adB" })])]),
      ]),
      { fonts: { Lig: buildLigatureTtf(), Soft: buildAstralTtf(0xad, 333) } },
    );
    expect(face(bytes, "t").content).toMatch(/<0004> Tj/);
  });

  it("the /DA keeps naming the one font a viewer types with", async () => {
    const bytes = await render({ font: ["Helvetica", "Cjk"] }, [
      TextField({ name: "t", value: "A日" }),
    ]);
    const { doc, widget } = face(bytes, "t");
    expect(latin1((doc.resolve(get(widget, "DA")) as { bytes: Uint8Array }).bytes)).toMatch(
      /^\/Helv /,
    );
  });
});

describe("a field face draws color emoji from the document's emoji font", () => {
  it("draws the emoji as color layers beside the text, reporting nothing", async () => {
    const missing = vi.fn();
    const bytes = await render(
      { emoji: "Emoji" },
      [TextField({ name: "t", value: "Hi \u{1F600}" })],
      {
        onMissingGlyphs: missing,
      },
    );
    const { content } = face(bytes, "t");
    expect(content).toMatch(/\(Hi \) Tj/);
    expect(content).toMatch(/ET\n1.000 0.000 0.000 rg\n[\s\S]*\nf\n/); // the red layer, after the text
    expect(content).toMatch(/0.000 0.000 1.000 rg\n/); // the blue one
    expect(missing).not.toHaveBeenCalled();
  });

  it("paints in line order, so the letter after an emoji is drawn over it", async () => {
    const bytes = await render({ emoji: "Emoji" }, [
      TextField({ name: "t", value: "A\u{1F600}B" }),
    ]);
    const { content } = face(bytes, "t");
    const [a, emoji, b] = ["(A) Tj", "\nf\n", "(B) Tj"].map((s) => content.indexOf(s));
    expect(a).toBeLessThan(emoji);
    expect(emoji).toBeLessThan(b);
    // The text after the emoji starts a text object of its own, in the field's font and color.
    expect(content).toMatch(
      /\nf\nBT \/Helv [\d.]+ Tf 0.000 0.000 0.000 rg\n1 0 0 1 [\d.]+ [\d.]+ Tm \(B\) Tj\nET/,
    );
  });

  it("paints a caption in line order too", async () => {
    const bytes = await render({ emoji: "Emoji" }, [
      PushButton({ name: "button", label: "A\u{1F600}B", fontSize: 10 }),
    ]);
    const { content } = face(bytes, "button");
    expect(content.indexOf("\nf\n")).toBeLessThan(content.indexOf("(B) Tj"));
    // A fresh text object places its first piece absolutely again, on the caption's baseline.
    const at = (letter: string) =>
      new RegExp(`rg ([\\d.]+) ([\\d.]+) Td \\(${letter}\\) Tj ET`)
        .exec(content)!
        .slice(1)
        .map(Number);
    const [ax, ay] = at("A");
    const [bx, by] = at("B");
    expect(by).toBe(ay);
    expect(bx).toBeGreaterThan(ax);
  });

  it("starts the text after an emoji in the font it continues in", async () => {
    const bytes = await render({ font: ["Helvetica", "Cjk"], emoji: "Emoji" }, [
      TextField({ name: "t", value: "日\u{1F600}日" }),
    ]);
    const { content } = face(bytes, "t");
    // The first text object opens in Helv and switches; the one after the emoji opens in the fallback.
    expect(
      content.match(/BT \/F\d+ [\d.]+ Tf [\d. ]+rg\n1 0 0 1 [\d.]+ [\d.]+ Tm <0001> Tj\nET/g),
    ).toHaveLength(1);
  });

  it("advances by the emoji as a Text measures it", async () => {
    const bytes = await render({ emoji: "Emoji" }, [
      TextField({ name: "t", value: "\u{1F600}A", fontSize: 10, borderWidth: 0 }),
    ]);
    const emoji = (
      await measure(Text("\u{1F600}", { size: 10 }), {
        document: Document({ emoji: "Emoji" }, []),
        fonts,
      })
    ).width;
    const x = Number(/1 0 0 1 ([\d.]+) [\d.]+ Tm \(A\)/.exec(face(bytes, "t").content)![1]);
    expect(x).toBeCloseTo(2 + emoji, 2); // the field's inset, then the emoji
  });

  it("a gradient emoji paints with a shading of the face's own", async () => {
    const bytes = await renderToBytes(
      Document({ emoji: "Grad" }, [Page([Column([TextField({ name: "t", value: "\u{1F600}" })])])]),
      { fonts: { Grad: buildColorV1Ttf(0x1f600) } },
    );
    const { content, shadings } = face(bytes, "t");
    expect(shadings).toEqual(["Sh1"]);
    expect(content).toMatch(/\/Sh1 sh/);
  });

  it("a sequence the font ligates is one glyph", async () => {
    const bytes = await renderToBytes(
      Document({ emoji: "Seq" }, [
        Page([Column([TextField({ name: "t", value: "\u{1F1E9}\u{1F1EA}" })])]),
      ]),
      { fonts: { Seq: buildEmojiSequenceTtf() } },
    );
    // Glyph 1 is a COLR base of two layers: two fills, not the two plain squares of its parts.
    expect(face(bytes, "t").content.match(/\nf\n/g)).toHaveLength(2);
  });

  it("pairs flags as Text does: a rejected flag does not lend a part to the next", async () => {
    // Only 🇩🇪 is a flag here. In 🇹🇩🇪🇬 the pairs are 🇹🇩 and 🇪🇬, neither drawn as one: no color layer.
    const bytes = await renderToBytes(
      Document({ emoji: "Seq" }, [
        Page([Column([TextField({ name: "t", value: "\u{1F1F9}\u{1F1E9}\u{1F1EA}\u{1F1EC}" })])]),
      ]),
      { fonts: { Seq: buildEmojiSequenceTtf() } },
    );
    expect(face(bytes, "t").content).not.toMatch(/\nf\n/);
  });

  it("wraps a multiline value by the width its sequences are drawn at", async () => {
    // Each 🇩🇪 is one 10pt glyph: "🇩🇪🇩🇪 🇩🇪🇩🇪" is 20 + 2.78 + 20 = 42.78pt and fits an inner width of 44.
    const bytes = await renderToBytes(
      Document({ emoji: "Seq" }, [
        Page([
          Column([
            TextField({
              name: "t",
              value: "\u{1F1E9}\u{1F1EA}\u{1F1E9}\u{1F1EA} \u{1F1E9}\u{1F1EA}\u{1F1E9}\u{1F1EA}",
              multiline: true,
              fontSize: 10,
              width: 50,
              height: 60,
            }),
          ]),
        ]),
      ]),
      { fonts: { Seq: buildEmojiSequenceTtf() } },
    );
    expect(face(bytes, "t").content.match(/\nf\n/g)).toHaveLength(8); // four flags, two layers each
    // ...and all on one line: the blue layer starts at one height in every flag.
    const curves = face(bytes, "t").content.matchAll(/1.000 rg\n[\d.]+ ([\d.]+) m\n/g);
    expect(new Set([...curves].map((m) => m[1])).size).toBe(1);
  });

  it("an emoji only an image source has is left out and reported - a face fetches nothing", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const missing = vi.fn();
    const bytes = await renderToBytes(
      Document({ emoji: { url: "https://stub.test/" } }, [
        Page([Column([TextField({ name: "t", value: "A\u{1F600}" })])]),
      ]),
      { onMissingGlyphs: missing },
    );
    expect(face(bytes, "t").content).toMatch(/\(A\) Tj/);
    expect(missing).toHaveBeenCalledWith(["\u{1F600}"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("in a color font of its own, an emoji the font lacks is not taken from the image source", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const missing = vi.fn();
    const bytes = await renderToBytes(
      Document({ font: "Emoji", emoji: { url: "https://stub.test/" } }, [
        Page([Column([TextField({ name: "t", value: "\u{1F600}\u{1F603}" })])]),
      ]),
      { fonts, onMissingGlyphs: missing },
    );
    expect(face(bytes, "t").content.match(/\nf\n/g)).toHaveLength(2); // the one it has, two layers
    expect(missing).toHaveBeenCalledWith(["\u{1F603}"]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

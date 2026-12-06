import { describe, it, expect, vi, afterEach } from "vitest";
import { renderPdf, Document, Page, measure } from "../../../src/lib/api/structure.ts";
import { Text, span } from "../../../src/lib/api/text.ts";
import { Box } from "../../../src/lib/api/layout.ts";
import { PDFObjectManager } from "../../../src/lib/utils/pdf-object-manager.ts";
import { FontStyle } from "../../../src/lib/common/font-style.ts";
import type { IRNode, TextRun } from "../../../src/lib/ir/display-list.ts";
import { buildEmojiSequenceTtf } from "../utils/ttf-fixture.ts";
import { drawnNodes } from "../support/drawn.ts";
import { BoxConstraints } from "../../../src/lib/layout/box-constraints.ts";
import { splitByFont } from "../../../src/lib/text/font-fallback.ts";

// The fixture ligates 🇩🇪 and 👨‍👩 to ONE color glyph (two layers, advance one em); their parts alone
// are plain glyphs of 0.6 em. One drawn sequence = exactly two paths.
const fonts = { Emoji: buildEmojiSequenceTtf() };
const doc = (...content: Parameters<typeof Page>[0]) =>
  Document({ emoji: "Emoji" }, [Page(content)]);

async function drawn(...content: Parameters<typeof Page>[0]): Promise<IRNode[]> {
  const pages = await drawnNodes(() => renderPdf(doc(...content), { fonts }));
  return pages.flat();
}
const runs = (nodes: IRNode[]) => nodes.filter((n): n is TextRun => n.type === "text");
const paths = (nodes: IRNode[]) => nodes.filter((n) => n.type === "path");
const width = async (el: Parameters<typeof measure>[0], w?: number) =>
  (await measure(el, { document: doc(), fonts, width: w })).width;

afterEach(() => vi.unstubAllGlobals());

describe("emoji sequences - one glyph through every path", () => {
  it("measures a sequence as its one glyph, and draws the next letter exactly there", async () => {
    const a = await width(Text("A", { size: 100 }));
    expect(await width(Text("A🇩🇪", { size: 100 }))).toBeCloseTo(a + 100, 6);

    const nodes = await drawn(Text("A🇩🇪B", { size: 100 }));
    expect(paths(nodes)).toHaveLength(2);
    const [first, second] = runs(nodes);
    expect([first.text, second.text]).toEqual(["A", "B"]);
    expect(second.x - first.x).toBeCloseTo(a + 100, 6);
  });

  it("a ZWJ sequence keeps its joiner: nothing dropped, one glyph drawn", async () => {
    const missing = vi.fn();
    const pages = await drawnNodes(() =>
      renderPdf(doc(Text("👨‍👩", { size: 100 })), { fonts, onMissingGlyphs: missing }),
    );
    expect(missing).not.toHaveBeenCalled();
    expect(paths(pages.flat())).toHaveLength(2);
    expect(runs(pages.flat())).toHaveLength(0);
  });

  it("letterSpacing counts a sequence as ONE glyph", async () => {
    const gain = async (text: string) =>
      (await width(Text(text, { size: 100, letterSpacing: 10 }))) -
      (await width(Text(text, { size: 100 })));
    expect(await gain("A🇩🇪B")).toBeCloseTo(await gain("ABA"), 6);
  });

  it("breakWord never cuts between the halves of a flag", async () => {
    const nodes = await drawn(
      Box({ width: 130 }, [Text("🇩🇪🇩🇪🇩🇪", { size: 100, breakWord: true })]),
    );
    expect(paths(nodes)).toHaveLength(6);
    expect(runs(nodes)).toHaveLength(0);
  });

  it("breakWord leaves a lone sequence whole even where it does not fit", async () => {
    const nodes = await drawn(Box({ width: 50 }, [Text("🇩🇪", { size: 100, breakWord: true })]));
    expect(paths(nodes)).toHaveLength(2);
    expect(runs(nodes)).toHaveLength(0);
  });

  it("an ellipsis replaces whole sequences, never half of one", async () => {
    const nodes = await drawn(
      Box({ width: 250 }, [Text("🇩🇪 🇩🇪 🇩🇪 🇩🇪", { size: 100, maxLines: 1, overflow: "ellipsis" })]),
    );
    // "🇩🇪 🇩🇪" fits, the dots do not fit after it: they take the second flag's place and its space.
    expect(paths(nodes)).toHaveLength(2);
    expect(runs(nodes).map((r) => r.text)).toEqual(["..."]);
  });

  it("dots that fit go after the last sequence, which stays whole", async () => {
    const nodes = await drawn(
      Box({ width: 320 }, [Text("🇩🇪 🇩🇪 🇩🇪 🇩🇪", { size: 100, maxLines: 1, overflow: "ellipsis" })]),
    );
    expect(paths(nodes)).toHaveLength(4);
    expect(
      runs(nodes)
        .map((r) => r.text.trim())
        .filter(Boolean),
    ).toEqual(["..."]);
  });

  it("a fallback stack hands the whole sequence to the font that has its first code point", async () => {
    const pages = await drawnNodes(() =>
      renderPdf(Document([Page([Text("A🇩🇪", { size: 100, font: ["Helvetica", "Emoji"] })])]), {
        fonts,
      }),
    );
    expect(paths(pages.flat())).toHaveLength(2);
    expect(runs(pages.flat()).map((r) => r.text)).toEqual(["A"]);
  });

  it("a keycap whose digit the text font has is still drawn as one emoji", async () => {
    expect(paths(await drawn(Text("1️⃣", { size: 100 })))).toHaveLength(2);
    const pages = await drawnNodes(() =>
      renderPdf(Document([Page([Text("1️⃣ 1", { size: 100, font: ["Helvetica", "Emoji"] })])]), {
        fonts,
      }),
    );
    expect(paths(pages.flat())).toHaveLength(2);
    expect(runs(pages.flat()).map((r) => [r.text, r.fontFamily])).toEqual([[" 1", "Helvetica"]]);
  });

  it("a font without a VS16 glyph ligates the sequence without it, as Noto does", async () => {
    const noVs16 = { Emoji: buildEmojiSequenceTtf("DFLT", "ccmp", false) };
    const nodes = (
      await drawnNodes(() => renderPdf(doc(Text("1️⃣", { size: 100 })), { fonts: noVs16 }))
    ).flat();
    expect(paths(nodes)).toHaveLength(2);
    expect(runs(nodes)).toHaveLength(0);
    expect(
      (await measure(Text("1️⃣", { size: 100 }), { document: doc(), fonts: noVs16 })).width,
    ).toBeCloseTo(100, 6);
  });

  it("a font that ligates under latn liga, where text is shaped, draws the same one glyph", async () => {
    const latn = { Emoji: buildEmojiSequenceTtf("latn", "liga") };
    const a = (await measure(Text("A", { size: 100 }), { document: doc(), fonts: latn })).width;
    const nodes = (
      await drawnNodes(() => renderPdf(doc(Text("A🇩🇪B", { size: 100 })), { fonts: latn }))
    ).flat();
    expect(paths(nodes)).toHaveLength(2);
    const [first, second] = runs(nodes);
    expect(second.x - first.x).toBeCloseTo(a + 100, 6);
  });

  it("right to left: each sequence stays whole and in its own order", async () => {
    // `*` is a neutral, so `*️⃣` alone in a right-to-left line comes out of bidi reversed.
    const nodes = await drawn(Text("🇩🇪 👨‍👩 *️⃣", { size: 100, direction: "rtl" }));
    expect(paths(nodes)).toHaveLength(6);
    expect(runs(nodes).filter((r) => r.text.trim() !== "")).toHaveLength(0);
  });

  it("an image source names the file by the whole sequence and sizes it one em", async () => {
    const PNG_1x1 = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg==",
      "base64",
    );
    const fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => PNG_1x1 });
    vi.stubGlobal("fetch", fetch);
    const source = Document({ emoji: { url: "https://stub.test/", format: "png" } }, [
      Page([Text("A🇩🇪B", { size: 100 })]),
    ]);
    const a = (await measure(Text("A", { size: 100 }), { document: source })).width;
    expect((await measure(Text("A🇩🇪", { size: 100 }), { document: source })).width).toBeCloseTo(
      a + 100,
      6,
    );

    const nodes = (await drawnNodes(() => renderPdf(source))).flat();
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["https://stub.test/1f1e9-1f1ea.png"]);
    const images = nodes.filter((n) => n.type === "image");
    expect(images).toHaveLength(1);
    expect(images[0].width).toBeCloseTo(100, 6);
    const [first, second] = runs(nodes);
    expect(second.x - first.x).toBeCloseTo(a + 100, 6);
  });

  it("a sequence no font ligates keeps the old path: code point by code point", () => {
    const om = new PDFObjectManager();
    om.registerCustomFont("Emoji", buildEmojiSequenceTtf());
    expect(om.drawsAsOneEmoji("🇪🇩", "Emoji", FontStyle.Normal)).toBe(false);
    expect(om.getStringWidth("🇪🇩", "Emoji", 100, FontStyle.Normal)).toBeCloseTo(120, 6);
    expect(om.getStringWidth("🇩🇪", "Emoji", 100, FontStyle.Normal)).toBeCloseTo(100, 6);
  });

  it("a run the font rejects whole still draws a sequence inside it as one", async () => {
    // `1️` starts a joined run no font ligates; the 👨‍👩 after its joiner is still one glyph.
    const nodes = await drawn(Text("1\ufe0f\u200d👨\u200d👩", { size: 100 }));
    expect(paths(nodes)).toHaveLength(2);
  });

  it("a rejected flag keeps its pair: no flag is read across two", async () => {
    // 🇹🇩 is rejected, 🇪🇬 too - the 🇩🇪 straddling them is not in the text.
    const text = "\u{1F1F9}\u{1F1E9}\u{1F1EA}\u{1F1EC}";
    expect(paths(await drawn(Text(text, { size: 100 })))).toHaveLength(0);
    const pages = await drawnNodes(() =>
      renderPdf(Document([Page([Text(text, { size: 100, font: ["Helvetica", "Emoji"] })])]), {
        fonts,
      }),
    );
    expect(paths(pages.flat())).toHaveLength(0);
  });

  it("rejected flags all in one family stay one run, however many", () => {
    // 🇩🇩 is no flag the font draws; split only where a run began inside one, never per flag.
    const om = new PDFObjectManager();
    om.registerCustomFont("Emoji", buildEmojiSequenceTtf());
    const text = "\u{1F1E9}\u{1F1E9}".repeat(1000);
    expect(splitByFont(text, "Emoji", ["Helvetica"], FontStyle.Normal, om)).toBeUndefined();
  });

  it("a sequence the font ligates only in part is not drawn as one", () => {
    const om = new PDFObjectManager();
    om.registerCustomFont("Emoji", buildEmojiSequenceTtf());
    // 👨‍👩 merges, the trailing ‍👨 stays: three glyphs, so code point by code point.
    expect(om.drawsAsOneEmoji("👨‍👩‍👨", "Emoji", FontStyle.Normal)).toBe(false);
  });

  it("an underline steps around no ink of the parts a sequence is drawn without", () => {
    const om = new PDFObjectManager();
    om.registerCustomFont("Emoji", buildEmojiSequenceTtf());
    const ink = (text: string) =>
      om.getInkSpansInBand(text, 100, "Emoji", FontStyle.Normal, 50, 40);
    expect(ink("🇩🇪")).toEqual([]);
    expect(ink("🇪🇩").length).toBeGreaterThan(0);
  });

  it("a sequence no font draws as one still finds each part's font in the stack", async () => {
    const missing = vi.fn();
    const pages = await drawnNodes(() =>
      renderPdf(Document([Page([Text("#️⃣", { size: 100, font: ["Emoji", "Helvetica"] })])]), {
        fonts,
        onMissingGlyphs: missing,
      }),
    );
    expect(missing).not.toHaveBeenCalled();
    expect(runs(pages.flat()).map((r) => [r.text, r.fontFamily])).toContainEqual([
      "#",
      "Helvetica",
    ]);
  });

  it("dropping a sequence for the dots keeps the line inside its box", async () => {
    // Spaced wide, the dots are wider than the flag they replace: what stays before them shrinks.
    const style = { size: 100, letterSpacing: 60 };
    const box = 380;
    const nodes = await drawn(
      Box({ width: box }, [Text("A 🇩🇪 🇩🇪", { ...style, maxLines: 1, overflow: "ellipsis" })]),
    );
    const left = Math.min(...runs(nodes).map((r) => r.x));
    for (const r of runs(nodes)) {
      const right = r.x + (await width(Text(r.text, style)));
      expect(right - left).toBeLessThanOrEqual(box + 1e-6);
    }
    expect(runs(nodes).map((r) => r.text)).toContain("...");
  });

  it("the dots shorten every span before them as far as needed, not only the last", async () => {
    // Dots in the wide span do not fit after "AB": that span goes too, and "AB" ends in the dots.
    const box = 700;
    const nodes = await drawn(
      Box({ width: box }, [
        Text([span("AB"), span("i ", { letterSpacing: 200 }), span("🇩🇪 🇩🇪")], {
          size: 100,
          maxLines: 1,
          overflow: "ellipsis",
        }),
      ]),
    );
    expect(paths(nodes)).toHaveLength(0);
    expect(runs(nodes).map((r) => r.text)).toEqual(["AB..."]);
    expect(await width(Text("AB...", { size: 100 }))).toBeLessThanOrEqual(box);
  });

  it("breakWord's floor is the widest sequence, not its widest part", () => {
    const om = new PDFObjectManager();
    om.registerCustomFont("Emoji", buildEmojiSequenceTtf());
    const ctx = { metrics: om, pageConfig: { width: 595, height: 842, margin: 0 } } as never;
    const text = Text("🇩🇪🇩🇪", { size: 100, font: "Emoji", breakWord: true });
    text.calculateLayout(BoxConstraints.loose(595, Infinity), { x: 0, y: 0 }, ctx);
    expect(text.minIntrinsicMain(true, ctx)).toBeCloseTo(100, 6);
  });

  it("a sequence's parts may kern, its one glyph does not", async () => {
    const kerned = { Emoji: buildEmojiSequenceTtf("DFLT", "ccmp", true, -100) };
    // The pair lives in the emoji font, so the run must be set in it to be kerned at all.
    const style = { size: 100, font: "Emoji" };
    const w = async (text: string) =>
      (await measure(Text(text, style), { document: doc(), fonts: kerned })).width;
    expect(await w("🇩🇪")).toBeCloseTo(100, 6);
    expect(await w("🇪🇩🇩🇪")).toBeCloseTo(220, 6);
  });
});

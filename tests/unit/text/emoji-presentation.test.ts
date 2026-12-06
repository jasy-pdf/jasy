import { describe, it, expect, vi, afterEach } from "vitest";
import { renderPdf, Document, Page, measure } from "../../../src/lib/api/structure.ts";
import { Text } from "../../../src/lib/api/text.ts";
import type { IRNode, TextRun } from "../../../src/lib/ir/display-list.ts";
import { buildAstralTtf, buildColorTtf, buildEmojiSequenceTtf } from "../utils/ttf-fixture.ts";
import { drawnNodes } from "../support/drawn.ts";
import { isEmojiByDefault } from "../../../src/lib/text/emoji-codepoints.ts";
import { EMOJI_PRESENTATION } from "../../../src/lib/text/emoji-presentation.ts";

// An emoji font only takes what Unicode draws as emoji by default, or what the text font lacks: Noto
// has color digits, and "Invoice 1234" must stay in the text font.
const runs = (nodes: IRNode[]) => nodes.filter((n): n is TextRun => n.type === "text");
const paths = (nodes: IRNode[]) => nodes.filter((n) => n.type === "path");
const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg==",
  "base64",
);

async function drawn(
  emojiFor: number,
  text: string,
  font?: string,
  extra: Record<string, Buffer> = {},
): Promise<IRNode[]> {
  const fonts = { Emoji: buildColorTtf(emojiFor), ...extra };
  const doc = Document({ emoji: "Emoji" }, [Page([Text(text, { size: 100, font })])]);
  return (await drawnNodes(() => renderPdf(doc, { fonts }))).flat();
}

afterEach(() => vi.unstubAllGlobals());

describe("emoji presentation - text by default stays in the text font", () => {
  it("a digit the text font has is drawn and measured in the text font", async () => {
    const nodes = await drawn(0x31, "Invoice 1");
    expect(paths(nodes)).toHaveLength(0);
    expect(runs(nodes).map((r) => [r.text, r.fontFamily])).toEqual([["Invoice 1", "Helvetica"]]);

    const fonts = { Emoji: buildColorTtf(0x31) };
    const width = async (emoji?: string) =>
      (
        await measure(Text("1", { size: 100 }), {
          document: Document(emoji ? { emoji } : {}, []),
          fonts,
        })
      ).width;
    expect(await width("Emoji")).toBeCloseTo(await width(), 6);
  });

  it("a text-default character the text font lacks still comes from the emoji font", async () => {
    expect(paths(await drawn(0x2764, "❤"))).not.toHaveLength(0);
  });

  it("an emoji-default character comes from the emoji font even where the text font has it", async () => {
    const nodes = await drawn(0x1f600, "\u{1F600}", "Text", { Text: buildAstralTtf(0x1f600) });
    expect(paths(nodes)).not.toHaveLength(0);
    expect(runs(nodes)).toHaveLength(0);
  });

  it("text set in the color font itself keeps its color glyphs", async () => {
    expect(paths(await drawn(0x31, "1", "Emoji"))).not.toHaveLength(0);
  });

  it("an image source leaves a text-default character the text font has alone", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => PNG_1x1 });
    vi.stubGlobal("fetch", fetch);
    const doc = Document({ emoji: { url: "https://stub.test/", format: "png" } }, [
      Page([Text("© ❤", { size: 100 })]),
    ]);
    const nodes = (await drawnNodes(() => renderPdf(doc))).flat();
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["https://stub.test/2764.png"]);
    expect(runs(nodes)[0].text).toBe("© ");
  });

  it("a VS16 asks for the emoji, whether the font has a glyph for it or not", async () => {
    for (const vs16 of [true, false]) {
      const fonts = {
        Emoji: buildEmojiSequenceTtf("DFLT", "ccmp", vs16),
        Text: buildAstralTtf(0x2764),
      };
      const doc = Document({ emoji: "Emoji" }, [
        Page([Text("\u2764\ufe0f \u2764", { size: 100, font: "Text" })]),
      ]);
      const nodes = (await drawnNodes(() => renderPdf(doc, { fonts }))).flat();
      expect(paths(nodes)).toHaveLength(2);
      expect(runs(nodes).map((r) => [r.text, r.fontFamily])).toEqual([[" \u2764", "Text"]]);
    }
  });

  it("a digit with VS16 is the emoji, the digit beside it text", async () => {
    const nodes = await drawn(0x31, "1\ufe0f 1");
    expect(paths(nodes)).not.toHaveLength(0);
    expect(runs(nodes).map((r) => [r.text, r.fontFamily])).toEqual([[" 1", "Helvetica"]]);
  });

  it("reads the table to its edges", () => {
    for (const [first, last] of EMOJI_PRESENTATION) {
      expect([first, last].map(isEmojiByDefault)).toEqual([true, true]);
      expect([first - 1, last + 1].map(isEmojiByDefault)).toEqual([false, false]);
    }
    expect([0x31, 0x23, 0xa9, 0x2764, 0x231a, 0x1f600].map(isEmojiByDefault)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
  });
});

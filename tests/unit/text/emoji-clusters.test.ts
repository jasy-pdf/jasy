import { describe, it, expect } from "vitest";
import { emojiSequenceAt, mayHoldEmojiSequence } from "../../../src/lib/text/emoji-clusters.ts";

// An emoji of several code points is ONE thing to measure, break and draw. These are the shapes UTS #51
// names; each must come back whole, and nothing around it may be pulled in.

const whole = (s: string) => expect(emojiSequenceAt(`a${s}b`, 1)).toBe(s.length);
const none = (s: string, at = 0) => expect(emojiSequenceAt(s, at)).toBe(0);

describe("an emoji sequence comes back whole", () => {
  it.each([
    ["a flag", "🇩🇪"],
    ["a skin tone", "👍🏽"],
    ["a ZWJ family", "👨‍👩‍👧"],
    ["a ZWJ profession with a tone", "👩🏽‍💻"],
    ["a ZWJ with VS16 inside", "🏳️‍🌈"],
    ["a VS16 form", "❤️"],
    ["a keycap", "1️⃣"],
    ["a keycap without VS16", "#⃣"],
    ["a keycap base in its VS16 form", "1\ufe0f"],
    ["a tag flag", "🏴󠁧󠁢󠁥󠁮󠁧󠁿"],
    ["eye in speech bubble", "👁️‍🗨️"],
  ])("%s", (_, s) => whole(s));
});

describe("nothing else is a sequence", () => {
  it("plain text and a single emoji", () => {
    none("hello");
    none("😅");
    none("x😅", 1);
  });

  it("a digit without a keycap", () => none("1"));

  it("a ZWJ chain ends after eight elements, so no scan runs through a whole paragraph", () => {
    const chain = Array(20).fill("👨").join("\u200d");
    expect(emojiSequenceAt(chain, 0)).toBe(8 * 2 + 7);
  });

  it("a lone regional indicator, and the odd one after a pair", () => {
    none("🇩");
    expect(emojiSequenceAt("🇩🇪🇫", 0)).toBe(4);
    none("🇩🇪🇫", 4);
  });

  it("a ZWJ that joins nothing ends the sequence before it", () => {
    expect(emojiSequenceAt("👍🏽‍x", 0)).toBe("👍🏽".length);
    none("👍‍x");
  });

  it("a ZWJ between letters, as in Devanagari or Arabic", () => {
    none("क्‍ष", 1);
    none("ل‍ا");
  });

  it("an unclosed tag run is not a tag flag", () => {
    none("🏴󠁧󠁢");
  });
});

describe("the cheap gate", () => {
  it("lets plain BMP text through untouched and stops at anything a sequence needs", () => {
    expect(mayHoldEmojiSequence("Grüße, € 12,50 – done")).toBe(false);
    for (const s of ["🇩🇪", "❤️", "#⃣", "a‍b"]) expect(mayHoldEmojiSequence(s)).toBe(true);
  });
});

describe("over random text", () => {
  // Seeded, so a failing case can be replayed.
  const pool = [..."ab1#🇩🇪🏽👍❤👨👩💻🏳🌈🏴", "‍", "️", "⃣", "\u{e0067}", "\u{e007f}"];
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;

  it("a sequence never splits a surrogate pair and always holds two code points or more", () => {
    for (let n = 0; n < 2000; n++) {
      const text = Array.from(
        { length: 1 + Math.floor(rand() * 8) },
        () => pool[Math.floor(rand() * pool.length)],
      ).join("");
      for (let i = 0; i < text.length; i++) {
        const len = emojiSequenceAt(text, i);
        if (len === 0) continue;
        const piece = text.slice(i, i + len);
        expect(piece.isWellFormed()).toBe(true);
        expect([...piece].length).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

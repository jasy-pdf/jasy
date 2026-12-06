import { emojiSequenceAt, rejectedSequenceStep } from "./emoji-clusters.ts";
import type { FontStyle } from "../common/font-style.ts";
import type { FontMetrics } from "../utils/font-metrics.ts";

/**
 * Font FALLBACK: picking, per code point, the first family in a stack that can draw it.
 *
 * `Text({ font: ["Inter", "NotoSansCJK"] })` should just work for mixed-script text. Without this a
 * code point the first family lacks comes out as `.notdef` - the empty box.
 *
 * The output is a list of pieces, each in ONE family, which is exactly the shape a styled `span`
 * already has. So the fallback reuses the whole segment machinery - breaking, bidi, shaping and
 * drawing all handle per-piece fonts already - instead of adding a second one beside it.
 */

/** A stretch of text that one family can draw. */
export interface FontRun {
  text: string;
  fontFamily: string;
}

/**
 * Split `text` into runs by family. Returns `undefined` when there is nothing to split - no stack, or
 * the first family draws everything - so a document that never asks for a fallback keeps its old path.
 *
 * A code point that NO family in the stack can draw stays with the first one, which then draws its
 * `.notdef`. That is what a browser does too: the fallback chain ends, and the missing glyph shows.
 */
export function splitByFont(
  text: string,
  fontFamily: string,
  fallback: readonly string[],
  fontStyle: FontStyle,
  metrics: FontMetrics,
): FontRun[] | undefined {
  if (fallback.length === 0) return undefined;

  const familyFor = (codePoint: number): string => {
    if (metrics.hasGlyph(codePoint, fontFamily, fontStyle)) return fontFamily;
    for (const family of fallback) {
      if (metrics.hasGlyph(codePoint, family, fontStyle)) return family;
    }
    return fontFamily; // nobody has it - the first family shows the missing glyph
  };

  const runs: FontRun[] = [];
  let current = "";
  let currentFamily = fontFamily;

  // An emoji sequence goes whole to the first family that draws it as one emoji - not the one its first
  // code point picks, since the digit of a keycap is in every text font. No such family: code point by
  // code point, so each part still finds the family that has it.
  const familyForSequence = (sequence: string): string | undefined =>
    [fontFamily, ...fallback].find((family) =>
      metrics.drawsAsOneEmoji?.(sequence, family, fontStyle),
    );

  let plainFrom = 0; // the first element of a rejected sequence goes code point by code point
  let plainUntil = 0;
  let runStart = 0;
  for (let i = 0; i < text.length; ) {
    // A run that began INSIDE such an element ends with it, so the next run starts on an element
    // boundary: a run of 🇩 + 🇪 out of 🇹🇩🇪🇬 is read as that flag downstream. A run that began on a
    // boundary pairs right anyway, and stays one run.
    if (i === plainUntil && current !== "" && runStart > plainFrom) {
      runs.push({ text: current, fontFamily: currentFamily });
      current = "";
    }
    const cp = text.codePointAt(i)!;
    const sequence = i >= plainUntil ? emojiSequenceAt(text, i) : 0;
    const whole = sequence ? familyForSequence(text.slice(i, i + sequence)) : undefined;
    if (sequence && !whole) [plainFrom, plainUntil] = [i, i + rejectedSequenceStep(text, i)];
    const len = whole ? sequence : cp > 0xffff ? 2 : 1;
    const family = whole ?? familyFor(cp);
    if (current !== "" && family !== currentFamily) {
      runs.push({ text: current, fontFamily: currentFamily });
      current = "";
    }
    if (current === "") runStart = i;
    currentFamily = family;
    current += text.slice(i, i + len);
    i += len;
  }
  if (current !== "") runs.push({ text: current, fontFamily: currentFamily });

  // Nothing substituted - no runs at all (empty text), or one in the family we started with. Say so,
  // and the caller keeps its cheaper path instead of being handed an empty list to draw.
  const unchanged = runs.length === 0 || (runs.length === 1 && runs[0].fontFamily === fontFamily);
  return unchanged ? undefined : runs;
}

import { isEmojiCodePoint } from "./emoji-codepoints.ts";

// Where an emoji of SEVERAL code points begins and ends (UTS #51, ED-17): a flag (two regional
// indicators or a tag sequence), a skin tone, a keycap, a VS16 form, and any of those joined by ZWJ.
// Pure Unicode - whether a font draws the sequence as one glyph is the font's question. Every path that
// walks text (measure, break, fallback, coverage, draw) asks HERE, so a sequence is never cut apart.

const ZWJ = 0x200d;
const VS16 = 0xfe0f;
const KEYCAP = 0x20e3;
const CANCEL_TAG = 0xe007f;
const MAX_JOINED = 8;

const isRegionalIndicator = (cp: number) => cp >= 0x1f1e6 && cp <= 0x1f1ff;
const isModifier = (cp: number) => cp >= 0x1f3fb && cp <= 0x1f3ff;
const isTag = (cp: number) => cp >= 0xe0020 && cp <= 0xe007e;
const isKeycapBase = (cp: number) => (cp >= 0x30 && cp <= 0x39) || cp === 0x23 || cp === 0x2a;

const width = (cp: number) => (cp > 0xffff ? 2 : 1);

/** Where one emoji element starting at `i` ends (a UTF-16 index), or -1 when none starts there. */
function elementEnd(text: string, i: number): number {
  const cp = text.codePointAt(i);
  if (cp === undefined) return -1;
  let j = i + width(cp);
  if (isRegionalIndicator(cp)) {
    const next = text.codePointAt(j);
    return next !== undefined && isRegionalIndicator(next) ? j + 2 : j;
  }
  if (isKeycapBase(cp)) {
    // A VS16 form on its own too (1️), as Unicode lists it; without one, only a keycap makes it emoji.
    const vs16 = text.codePointAt(j) === VS16;
    if (vs16) j++;
    return text.codePointAt(j) === KEYCAP ? j + 1 : vs16 ? j : -1;
  }
  // Below ©, only the keycap bases above are emoji: plain Latin text stops here.
  if (cp < 0xa9 || !isEmojiCodePoint(cp) || cp === VS16) return -1;
  if (text.codePointAt(j) === VS16) j++;
  const modifier = text.codePointAt(j);
  if (modifier !== undefined && isModifier(modifier)) j += 2;
  // A tag sequence (the flags of England, Scotland, Wales) is only one when it is closed.
  let k = j;
  while (isTag(text.codePointAt(k) ?? 0)) k += 2;
  if (k > j && text.codePointAt(k) === CANCEL_TAG) j = k + 2;
  return j;
}

/**
 * The length (UTF-16 units) of an emoji sequence of two or more code points starting at `i`, or 0 when
 * none does - a single code point is left to the ordinary path.
 */
export function emojiSequenceAt(text: string, i: number): number {
  let end = elementEnd(text, i);
  if (end < 0) return 0;
  // Bounded, so walking on after a rejected chain never rescans a whole paragraph of joined emoji: the
  // longest RGI sequence has four elements.
  for (let elements = 1; elements < MAX_JOINED && text.codePointAt(end) === ZWJ; elements++) {
    const next = elementEnd(text, end + 1);
    if (next < 0) break;
    end = next;
  }
  const first = text.codePointAt(i)!;
  return end - i > width(first) ? end - i : 0;
}

/**
 * Where to walk on when a font rejects the sequence at `i`: past its first element, code point by code
 * point. A sequence inside the rest may still be one glyph, but a flag keeps its pair - stepping one
 * code point would read 🇩🇪 out of 🇹🇩🇪🇬.
 */
export function rejectedSequenceStep(text: string, i: number): number {
  return elementEnd(text, i) - i;
}

/** Whether `text` may hold an emoji sequence at all: a cheap gate so plain text never walks the grammar. */
export function mayHoldEmojiSequence(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    // Every sequence holds a surrogate (an astral emoji, a regional indicator, a tag, a modifier), a
    // VS16, a keycap or a ZWJ.
    if ((unit >= 0xd800 && unit <= 0xdbff) || unit === VS16 || unit === KEYCAP || unit === ZWJ)
      return true;
  }
  return false;
}

/**
 * `text` cut so every emoji sequence `drawsAsOne` accepts is a piece of its own, or undefined when there
 * is none. A span per sequence is what keeps it whole: the text font never shapes it, the breaker
 * never splits it, and it is drawn as one glyph.
 */
export function splitAtEmojiSequences(
  text: string,
  drawsAsOne: (sequence: string) => boolean,
): string[] | undefined {
  if (!mayHoldEmojiSequence(text)) return undefined;
  const pieces: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; ) {
    const len = emojiSequenceAt(text, i);
    if (len > 0 && drawsAsOne(text.slice(i, i + len))) {
      if (i > start) pieces.push(text.slice(start, i));
      pieces.push(text.slice(i, i + len));
      i += len;
      start = i;
    } else {
      i += len > 0 ? rejectedSequenceStep(text, i) : text.codePointAt(i)! > 0xffff ? 2 : 1;
    }
  }
  if (pieces.length === 0) return undefined;
  if (start < text.length) pieces.push(text.slice(start));
  return pieces;
}

/** `text` as the units it may be cut between: code points, with every emoji sequence whole. */
export function cuttableUnits(text: string): string[] {
  if (!mayHoldEmojiSequence(text)) return [...text];
  const units: string[] = [];
  for (let i = 0; i < text.length; ) {
    const len = emojiSequenceAt(text, i) || (text.codePointAt(i)! > 0xffff ? 2 : 1);
    units.push(text.slice(i, i + len));
    i += len;
  }
  return units;
}

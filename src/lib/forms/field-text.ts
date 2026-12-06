import type { FontStyle } from "../common/font-style.ts";
import type { TextSegment } from "../elements/text-element.ts";
import { splitAtEmojiSequences } from "../text/emoji-clusters.ts";
import { splitByFont } from "../text/font-fallback.ts";
import { coverText, type CoverageResult } from "../text/glyph-coverage.ts";
import { breakSegmentsIntoLines } from "../text/line-breaker.ts";
import type { FontMetrics } from "../utils/font-metrics.ts";
import type { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import type { TTFParser } from "../utils/ttf-parser.ts";
import type { FaceFont } from "./appearance.ts";

/**
 * A field's text as a face draws it: split across a font stack and color emoji the way `Text` splits
 * it, then covered, broken and measured. Shared by creating a field and filling one, so a value looks
 * the same whichever of them drew it last.
 */

/** A font a field face draws in: the family and style it is measured under, and how it is written. */
export interface FaceFamily {
  family: string;
  style: FontStyle;
  face: FaceFont;
}

/**
 * The fonts of a face: the first is the one `/DA` names, the rest are tried in order for what it lacks.
 * `style` is the one the stack is split in, as a `Text` in it would be.
 */
export interface FaceFonts {
  style: FontStyle;
  faces: FaceFamily[];
}

/** One color glyph: a single emoji, or a sequence its font ligates to one glyph. */
export interface EmojiGlyph {
  font: TTFParser;
  glyph: number;
}

/** A piece of a drawn line: text in one font, or one color emoji. */
export type FieldPiece =
  | { text: string; width: number; font: FaceFamily; emoji?: undefined }
  | { text: string; width: number; emoji: EmojiGlyph; font?: undefined };

/** One line of a face, measured. */
export interface FieldLine {
  pieces: FieldPiece[];
  width: number;
  /** List box only: draw a selection highlight behind this row. */
  selected?: boolean;
}

/**
 * The part of `text` one family can draw, and the code points it cannot. A field face draws every
 * character as a glyph - a space too, which `coverText` leaves to the line breaker - so a font without
 * one would draw a .notdef there.
 */
function coverPlain(
  text: string,
  family: string,
  style: FontStyle,
  metrics: FontMetrics,
): CoverageResult {
  const covered = coverText(text, family, style, metrics, false);
  const lacks = (cp: number) => cp === 0x20 && !metrics.hasGlyph(cp, family, style);
  if (![...covered.text].some((c) => lacks(c.codePointAt(0)!))) return covered;
  const dropped = [...covered.dropped];
  let drawable = "";
  for (const c of covered.text) {
    if (lacks(c.codePointAt(0)!)) dropped.push(c.codePointAt(0)!);
    else drawable += c;
  }
  return { text: drawable, dropped };
}

/**
 * A value as a face shows it: a line break (CR, CRLF or LF) stays one in a multiline field and is a
 * SPACE in any other, as the field draws it.
 */
const shownText = (text: string, multiline: boolean): string =>
  multiline ? text.replace(/\r\n?/g, "\n") : text.replace(/\r\n?|\n/g, " ");

/**
 * A soft hyphen is never drawn as itself: invisible on one line, as in a browser's input, and on
 * several a break that draws "-" in the font of its run - so only where that font has a "-" (losing it
 * loses a break opportunity, nothing visible).
 */
function softHyphens(
  text: string,
  family: string,
  style: FontStyle,
  metrics: FontMetrics,
  multiline: boolean,
): string {
  if (!text.includes("\u00ad") || (multiline && metrics.hasGlyph(0x2d, family, style))) return text;
  return text.replace(/\u00ad/g, "");
}

/** The part of a field's text ONE font can draw, and the code points it cannot. */
export function coverFieldText(
  text: string,
  family: string,
  style: FontStyle,
  metrics: FontMetrics,
  multiline = false,
): CoverageResult {
  const shown = softHyphens(shownText(text, multiline), family, style, metrics, multiline);
  return coverPlain(shown, family, style, metrics);
}

/** The color glyph a FONT draws `text` as, when it is one emoji sequence; an image never. */
function fontSequence(
  text: string,
  family: string,
  style: FontStyle,
  om: PDFObjectManager,
): EmojiGlyph | undefined {
  const drawing = om.emojiSequence(text, family, style);
  return drawing && "font" in drawing ? drawing : undefined;
}

/**
 * A span's plain stretches and the color emoji among them, each emoji as the glyph its font draws. A
 * sequence the font ligates is a span of its own by now (`coverFieldSpans`), so it is the whole span;
 * anything else goes code point by code point. An emoji only an IMAGE source has stays text - a face
 * draws from fonts, and fetches nothing.
 */
function emojiParts(
  text: string,
  family: string,
  style: FontStyle,
  om: PDFObjectManager,
): Array<{ text: string; emoji?: EmojiGlyph }> {
  if (!om.getEmojiFont() && !om.getColorFont(family, style)) return [{ text }];
  const sequence = fontSequence(text, family, style, om);
  if (sequence) return [{ text, emoji: sequence }];
  const parts: Array<{ text: string; emoji?: EmojiGlyph }> = [];
  let plain = "";
  for (const char of text) {
    const cp = char.codePointAt(0)!;
    const source = om.emojiSource(cp, family, style);
    if (!source || source === "image") {
      plain += char;
      continue;
    }
    if (plain) parts.push({ text: plain });
    plain = "";
    parts.push({ text: char, emoji: { font: source, glyph: source.getGlyphIndex(cp) } });
  }
  if (plain || parts.length === 0) parts.push({ text: plain });
  return parts;
}

/**
 * What a face can draw of `text`, as spans in the font that draws each: the stack split per code point
 * and each emoji sequence a span of its own, as `Text` splits them - so the breaker measures a sequence
 * as the one glyph it is drawn as - color emoji kept, everything else covered; and the code points
 * nothing draws.
 */
export function coverFieldSpans(
  text: string,
  fonts: FaceFonts,
  om: PDFObjectManager,
  multiline = false,
): { spans: TextSegment[]; dropped: number[] } {
  const [primary, ...fallback] = fonts.faces;
  // On one line a soft hyphen is never drawn, so it goes before fonts are picked: a run it was given
  // would cut its neighbors apart, and a ligature across it with them.
  const lines = shownText(text, multiline);
  const shown = multiline ? lines : softHyphens(lines, primary!.family, primary!.style, om, false);
  const runs = splitByFont(
    shown,
    primary!.family,
    fallback.map((f) => f.family),
    fonts.style,
    om,
  ) ?? [{ text: shown, fontFamily: primary!.family }];
  const spans: TextSegment[] = [];
  const dropped: number[] = [];
  for (const run of runs) {
    const { family, style } = fonts.faces.find((f) => f.family === run.fontFamily)!;
    const text = softHyphens(run.text, family, style, om, multiline);
    const isSequence = (s: string) => fontSequence(s, family, style, om) !== undefined;
    for (const piece of splitAtEmojiSequences(text, isSequence) ?? [text]) {
      let content = "";
      for (const part of emojiParts(piece, family, style, om)) {
        if (part.emoji) {
          content += part.text;
          continue;
        }
        const covered = coverPlain(part.text, family, style, om);
        content += covered.text;
        dropped.push(...covered.dropped);
      }
      if (content) spans.push({ content, fontFamily: family, fontStyle: style });
    }
  }
  return { spans, dropped };
}

/** A line of spans, cut into the pieces it is drawn in and measured - an empty line too. */
export function fieldLine(
  spans: TextSegment[],
  fonts: FaceFonts,
  size: number,
  om: PDFObjectManager,
): FieldLine {
  const pieces: FieldPiece[] = [];
  for (const span of spans) {
    const font = fonts.faces.find((f) => f.family === span.fontFamily)!;
    for (const part of emojiParts(span.content, font.family, font.style, om)) {
      if (part.text === "") continue;
      const width = om.getStringWidth(part.text, font.family, size, font.style);
      pieces.push(
        part.emoji
          ? { text: part.text, width, emoji: part.emoji }
          : { text: part.text, width, font },
      );
    }
  }
  // An empty line is still drawn, as an empty string in the field's own font.
  if (pieces.length === 0) pieces.push({ text: "", width: 0, font: fonts.faces[0]! });
  return { pieces, width: pieces.reduce((sum, p) => sum + p.width, 0) };
}

/**
 * A field value as the lines it is DRAWN as, measured. An explicit line break is a line break, and
 * only then does width wrapping apply within each paragraph - wrapping on width alone ran the
 * paragraphs together. A single-line field is one line, however long.
 */
export function fieldLines(
  spans: TextSegment[],
  fonts: FaceFonts,
  size: number,
  maxWidth: number,
  om: PDFObjectManager,
  multiline: boolean,
): FieldLine[] {
  if (spans.length === 0) return [];
  if (!multiline) return [fieldLine(spans, fonts, size, om)];
  // CR, LF and CRLF all mean one break (PDF 7.3.4.2 says the same about a literal string); they are
  // LF by now.
  const paragraphs: TextSegment[][] = [[]];
  for (const span of spans) {
    span.content.split("\n").forEach((piece, i) => {
      if (i > 0) paragraphs.push([]);
      if (piece) paragraphs[paragraphs.length - 1]!.push({ ...span, content: piece });
    });
  }
  const { family, style } = fonts.faces[0]!;
  const defaults = { fontFamily: family, fontSize: size, fontStyle: style };
  return paragraphs.flatMap((paragraph) =>
    paragraph.length === 0
      ? [fieldLine([], fonts, size, om)]
      : breakSegmentsIntoLines(paragraph, defaults, maxWidth, om).map((line) =>
          fieldLine(line.segments, fonts, size, om),
        ),
  );
}

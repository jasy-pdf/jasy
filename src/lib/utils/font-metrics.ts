import type { FontStyle } from "../common/font-style.ts";
import type { FontVerticals } from "../text/line-metrics.ts";
import type { FontDecoration } from "../text/text-decoration.ts";
import type { Resources } from "../load/resources.ts";

/**
 * Read-only font measurement - the slice of the object manager that the layout pass
 * needs. Keeping layout (and, later, fragmentation) behind this interface means those
 * passes depend only on metrics, never on the PDF byte writer. `PDFObjectManager`
 * implements it today; a standalone metrics service can replace it later without
 * touching layout code.
 */
export interface FontMetrics {
  getStringWidth(
    text: string,
    fontFamily: string,
    fontSize: number,
    fontStyle: FontStyle,
    ligatures?: boolean,
  ): number;

  getCharWidth(
    char: string,
    fontSize: number,
    fullFontName?: string,
    fontName?: string,
    fontStyle?: FontStyle,
  ): number;

  /** Ascent / descent / lineGap of a face, in em fractions - the vertical counterpart of the widths
   *  above. Drives the line box and the baseline (see `text/line-metrics.ts`). */
  getFontVerticals(fontFamily: string, fontStyle: FontStyle): FontVerticals;

  /** Underline / strikethrough geometry of a face, in em fractions. GLYPH metrics, deliberately kept
   *  apart from the LINE metrics above (see `text/text-decoration.ts`). */
  getFontDecoration(fontFamily: string, fontStyle: FontStyle): FontDecoration;

  /** Whether kerning is on for this document. `runAdvance` reads it so a measured advance matches the
   *  drawn one (the backend emits a `TJ` under the same flag). */
  readonly kerningEnabled: boolean;

  /** Bumped whenever a face is registered, so a memoised measurement knows to drop it: the same family
   *  name can mean a different face afterwards - and when an emoji image arrives or fails, which changes
   *  what draws it. Optional - leaving it out means never invalidating. */
  readonly fontEpoch?: number;

  /** What the render loaded from URLs (and the author's own images), read by layout; asking for what is
   *  not there notes it for the Load layer. Optional: a metrics object used only for measuring has none. */
  readonly resources?: Resources;

  /** Per-adjacent-pair kerning of `text`, in em/1000 (negative tightens); length `codePoints - 1`,
   *  zero next to a space. Only meaningful when `kerningEnabled`. */
  getKernPairs(
    text: string,
    fontFamily: string,
    fontStyle: FontStyle,
    ligatures?: boolean,
  ): number[];

  /** Whether this family can draw the code point at all - what picks a face out of a fallback stack. */
  hasGlyph(codePoint: number, fontFamily: string, fontStyle: FontStyle): boolean;

  /** Whether the document draws this code point as colour emoji rather than from the text font - it
   *  is missing from that font on purpose, so glyph coverage must not touch it. */
  rendersAsEmoji?(codePoint: number, fontFamily: string, fontStyle: FontStyle): boolean;

  /** Whether the document draws `text`, one emoji sequence of several code points (a flag, a skin
   *  tone, a ZWJ family), as ONE emoji. Layout then keeps it a span of its own. */
  drawsAsOneEmoji?(text: string, fontFamily: string, fontStyle: FontStyle): boolean;

  /** Told when a code point had to be removed because no font could draw it - `about` is the element
   *  it was removed from. Optional: a metrics object used only for measuring (a test double) has
   *  nothing to report to. */
  reportMissingGlyph?(codePoints: number[], about?: object, page?: number): void;

  /** How many glyphs the run will DRAW, when a ligature made that differ from its code-point count.
   *  Absent or `undefined` means "the same", which is every Latin run. */
  shapedGlyphCount?(
    text: string,
    fontFamily?: string,
    fontStyle?: FontStyle,
    ligatures?: boolean,
  ): number | undefined;
}

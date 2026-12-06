import { Color } from "../common/color.ts";
import { FontStyle } from "../common/font-style.ts";
import {
  DEFAULT_TEXT_STYLE,
  ResolvedTextStyle,
  applyTextTransform,
  type TextTransform,
} from "../text/text-style.ts";
import type { FontMetrics } from "../utils/font-metrics.ts";
import { BoxConstraints, Offset, Size } from "../layout/box-constraints.ts";
import type { Direction } from "../text/bidi.ts";
import { splitByFont } from "../text/font-fallback.ts";
import { cuttableUnits, splitAtEmojiSequences } from "../text/emoji-clusters.ts";
import { runAdvance } from "../text/advance.ts";
import { Fragmentable, FragmentResult } from "../layout/fragmentation.ts";
import {
  type LineOptions,
  type RunStyle,
  runStyleOf,
  hyphenatorOf,
  type SegmentDefaults,
  type SegmentLine,
  singleLineWidth,
  MAX_SPACE_SHRINK,
  breakSegmentsIntoLines,
  TextOverflow,
} from "../text/line-breaker.ts";
import { hyphenPieces } from "../text/hyphen-breaks.ts";
import { spanHyphenation } from "../text/hyphenation.ts";
import {
  adjustForOrphansWidows,
  DEFAULT_ORPHANS,
  DEFAULT_WIDOWS,
  type OrphanWidowRule,
} from "../text/orphans-widows.ts";
import { lineBoxForSegmentLine, linesHeight } from "../text/line-metrics.ts";
import { HorizontalAlignment, LayoutContext, SizedPDFElement } from "./pdf-element.ts";
import { normalizeContent } from "../text/whitespace.ts";
import { coverText } from "../text/glyph-coverage.ts";
import { HYPHEN, type Hyphenator } from "../text/word-splitting.ts";
import { diagnose, pageOf } from "../common/diagnostics.ts";
import { BuiltFromContext } from "../layout/layout-cache.ts";
export interface TextSegment {
  content: string;
  fontStyle?: FontStyle;
  fontColor?: Color;
  fontFamily?: string;
  /** The rest of the family stack for THIS run; unset inherits the Text's own. */
  fontFallback?: string[];
  fontSize?: number;
  /** External URL: this segment becomes an inline hyperlink (a /Link annotation over its glyphs). */
  href?: string;
  /** Internal named destination (an `Anchor`): this segment links to it (a /GoTo /Link annotation). */
  dest?: string;
  /** Unset inherits the Text's own setting; `true`/`false` overrides it for this run only. */
  underline?: boolean;
  strikethrough?: boolean;
  skipInk?: boolean;
  /** Extra space after every glyph, in points; unset inherits the Text's own value. */
  letterSpacing?: number;
  textTransform?: TextTransform;
  wordSpacing?: number;
  ligatures?: boolean;
  /** How a word wider than the box splits, for the characters of THIS run (Chrome: a break after a
   *  character is allowed by that character's own `overflow-wrap`). */
  breakWord?: boolean;
  hyphenate?: Hyphenator;
  /**
   * CSS `vertical-align`, for a footnote marker or a formula index. Shifts THIS run's baseline;
   * it does not resize the text, and it does not change the line's height - set `fontSize` yourself
   * for the smaller look a browser's `<sup>` gets from its default stylesheet.
   */
  verticalAlign?: VerticalTextAlign;
}

/** How far a run sits off the baseline, as a fraction of its font size (up is positive). */
export const VERTICAL_TEXT_SHIFT: Record<VerticalTextAlign, number> = {
  baseline: 0,
  super: 1 / 3,
  sub: -1 / 5,
};

/** CSS `vertical-align`, the three values that mean something for a run of text. */
export type VerticalTextAlign = "baseline" | "super" | "sub";

/** Accessibility role for the tagged structure tree: a heading level or a paragraph (the default). */
export type TextRole = "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p";

interface TextElementParams {
  id?: string;
  /** Unset (undefined) inherits the cascaded size; see ResolvedTextStyle. */
  fontSize?: number;
  fontFamily?: string;
  /** The rest of the family stack, for code points `fontFamily` cannot draw. */
  fontFallback?: string[];
  fontStyle?: FontStyle;
  content: string | TextSegment[];
  color?: Color; // optional param
  textAlignment?: HorizontalAlignment;
  /** Cap the wrapped lines (default: unlimited / open-end). */
  maxLines?: number;
  /** Minimum lines that must stay behind at a page break (CSS `orphans`, default 2). */
  orphans?: number;
  /** Minimum lines that must carry over to the next page (CSS `widows`, default 2). */
  widows?: number;
  /** What to do past `maxLines`: `"clip"` (default) drops them, `"ellipsis"` ends with "…". */
  overflow?: TextOverflow;
  /** Line-height multiplier: each line is `fontSize * lineHeight` tall. Unset means the font's
   *  natural line height (`ascent + descent + lineGap`), like CSS `line-height: normal`. */
  lineHeight?: number;
  /** Draw a line under the text, at the position and thickness the font declares. */
  underline?: boolean;
  /** Draw a line through the text, at half its x-height. */
  strikethrough?: boolean;
  /** Let the underline step around descenders. Needs an embedded font. */
  skipInk?: boolean;
  /** Extra space after every glyph, in points (CSS `letter-spacing`). Default 0. */
  letterSpacing?: number;
  /** Base writing direction (CSS `direction`); decides where a line starts. Default `"ltr"`. */
  direction?: Direction;
  /** CSS `text-transform`; applied before the text is measured or drawn. */
  textTransform?: TextTransform;
  /** CSS `word-spacing`, in points: extra advance at every space. */
  wordSpacing?: number;
  /** CSS `text-indent`, in points: how far the first line starts in. */
  textIndent?: number;
  /** CSS `overflow-wrap: break-word` - split a word wider than its box, anywhere. */
  breakWord?: boolean;
  /** The font's ligatures; on unless switched off. */
  ligatures?: boolean;
  /** Language-aware splitting; a hyphen is drawn at the break. See text/word-splitting.ts. */
  hyphenate?: Hyphenator;
  /** Accessibility role for the tagged structure tree (heading level or paragraph; default `"p"`). */
  role?: TextRole;
  /** Set by pagination, not by authors: this element is the first N lines of a paragraph that
   *  continues on the next page. See `LineOptions.shownLines`. */
  shownLines?: number;
}

/**
 * A measurement in points has to be a real number. A NaN or an Infinity would travel all the way into
 * the content stream as a position - the backend refuses it there, but by then the message names a
 * coordinate rather than the property that was wrong. Rejected here, where the caller can see it.
 */
function finitePoints(value: number | undefined, name: string): number | undefined {
  if (value !== undefined && !Number.isFinite(value)) {
    throw new Error(`@jasy/pdf: Invalid ${name} ${value}: it must be a finite number of points.`);
  }
  return value;
}

export class TextElement extends SizedPDFElement implements Fragmentable {
  static override readonly displayName: string = "Text";
  // Author-set style; `undefined` means "inherit from the cascade". Kept so the style can be
  // re-resolved against whatever context lays the element out.
  private readonly rawFontSize?: number;
  private readonly rawFontFamily?: string;
  private readonly rawFontStyle?: FontStyle;
  private readonly rawColor?: Color;
  private readonly rawTextAlignment?: HorizontalAlignment;
  private readonly rawLineHeight?: number;
  private readonly rawUnderline?: boolean;
  private readonly rawStrikethrough?: boolean;
  private readonly rawSkipInk?: boolean;
  private readonly rawLetterSpacing?: number;
  private readonly rawDirection?: Direction;
  private readonly rawFontFallback?: string[];
  private readonly rawTextTransform?: TextTransform;
  private readonly rawWordSpacing?: number;
  private readonly rawTextIndent?: number;
  private readonly rawBreakWord?: boolean;
  private readonly rawLigatures?: boolean;
  private readonly rawHyphenate?: Hyphenator;

  // Resolved style (raw -> inherited -> built-in default). Seeded to the built-in default in the
  // constructor so the element is self-sufficient, then refined against the cascade at layout time.
  private fontSize!: number;
  private fontFamily!: string;
  private fontStyle!: FontStyle;
  private color!: Color;
  private textAlignment!: HorizontalAlignment;
  private lineHeight?: number; // undefined = the font's natural line height
  private underline!: boolean;
  private strikethrough!: boolean;
  private skipInk!: boolean;
  private letterSpacing!: number;
  private direction!: Direction;
  private fontFallback!: string[];
  // What the layout pass resolved the content to (transform applied, split by font). The render pass
  // has no metrics of its own, so it MUST read the same thing layout measured, not recompute it.
  private resolved?: TextSegment[];
  private broken = new BuiltFromContext<SegmentLine[]>(() => false);
  private textTransform!: TextTransform;
  private wordSpacing!: number;
  private textIndent!: number;
  private breakWord!: boolean;
  private ligatures!: boolean;
  private hyphenate?: Hyphenator;

  private content: string | TextSegment[];
  /** What `covered` had to remove, reported where the text is laid out on its page (see
   *  `calculateLayout`). A split paragraph's first piece carries its parent's, as `lostBefore`. */
  private lostGlyphs: number[] = [];
  private lostBefore: number[] = [];
  private maxLines?: number;
  private orphans?: number;
  private widows?: number;
  private overflow: TextOverflow;
  private readonly role?: TextRole; // accessibility role (tagged PDF); undefined = paragraph
  private readonly shownLines?: number; // a piece of a split paragraph: its first N lines

  constructor({
    fontSize,
    content,
    fontFamily,
    fontStyle,
    color,
    textAlignment,
    maxLines,
    orphans,
    widows,
    overflow = "clip",
    lineHeight,
    underline,
    strikethrough,
    skipInk,
    letterSpacing,
    direction,
    fontFallback,
    textTransform,
    wordSpacing,
    textIndent,
    breakWord,
    hyphenate,
    ligatures,
    role,
    shownLines,
  }: TextElementParams) {
    super({ x: 0, y: 0 });
    this.role = role;
    this.shownLines = shownLines;

    this.rawFontSize = fontSize;
    this.rawFontFamily = fontFamily;
    this.rawFontStyle = fontStyle;
    this.rawColor = color;
    this.rawTextAlignment = textAlignment;
    this.rawLineHeight = lineHeight;
    this.rawUnderline = underline;
    this.rawStrikethrough = strikethrough;
    this.rawSkipInk = skipInk;
    this.rawLetterSpacing = letterSpacing;
    this.rawDirection = direction;
    this.rawFontFallback = fontFallback;
    this.rawTextTransform = textTransform;
    this.rawWordSpacing = finitePoints(wordSpacing, "wordSpacing");
    this.rawTextIndent = finitePoints(textIndent, "textIndent");
    this.rawBreakWord = breakWord;
    this.rawLigatures = ligatures;
    this.rawHyphenate = hyphenate;
    // Control characters have no glyph and would be DRAWN as .notdef boxes; `\n` survives
    // because the breaker treats it as a hard break. See text/whitespace.ts.
    this.content = normalizeContent(content);
    this.maxLines = maxLines;
    this.orphans = orphans;
    this.widows = widows;
    this.overflow = overflow;
    this.applyStyle(DEFAULT_TEXT_STYLE);
  }

  // Resolve the author-set values against the cascade: explicit > inherited (ctx) > built-in default.
  private resolveStyle(ctx: LayoutContext): void {
    this.applyStyle(ctx.textStyle ?? DEFAULT_TEXT_STYLE);
  }

  /**
   * The last `display(metrics)` result, with what it depended on - recasing, coverage and the fallback
   * split each walk the whole text, and every measure, break and draw asks again.
   *
   * COMPARED, not cleared in `resolveStyle`: that runs on every pass and resolves to the same values,
   * so clearing would drop the answer exactly when it is about to be reused.
   */
  private displayed?: {
    metrics: FontMetrics;
    epoch: number;
    family: string;
    style: FontStyle;
    transform: TextTransform;
    fallback: readonly string[];
    value: TextSegment[];
  };

  /** Justified lines may be squeezed to keep a word; every other alignment gets no slack. Read by the
   *  breaker in BOTH passes, or a measured line and a drawn one would disagree about where it ends. */
  /**
   * The content as it is measured AND drawn - `text-transform` applied. One place, so a recased
   * paragraph can never be measured in one casing and drawn in another (`ABC` and `abc` are not the
   * same width in most fonts).
   */
  private display(metrics?: FontMetrics): TextSegment[] {
    const memo = this.displayed;
    if (
      metrics &&
      memo &&
      memo.metrics === metrics &&
      // A face registered since then changes what is drawable and how the fallback stack splits.
      memo.epoch === (metrics.fontEpoch ?? 0) &&
      memo.family === this.fontFamily &&
      memo.style === this.fontStyle &&
      memo.transform === this.textTransform &&
      memo.fallback === this.fontFallback
    )
      return memo.value;
    const cased = this.recased();
    // A SPAN may bring its own stack, so the element's being empty is not enough to skip the pass.
    const anyStack =
      this.fontFallback.length > 0 || cased.some((seg) => (seg.fontFallback?.length ?? 0) > 0);
    if (!metrics) return cased;
    const remember = (value: TextSegment[]) => {
      this.displayed = {
        metrics,
        epoch: metrics.fontEpoch ?? 0,
        family: this.fontFamily,
        style: this.fontStyle,
        transform: this.textTransform,
        fallback: this.fontFallback,
        value,
      };
      return value;
    };
    if (!anyStack) return remember(this.covered(this.emojiSpans(cased, metrics), metrics));
    // Font fallback splits a span into more spans - one per family. Nothing new downstream.
    const out: TextSegment[] = [];
    for (const seg of cased) {
      const runs = splitByFont(
        seg.content,
        seg.fontFamily ?? this.fontFamily,
        seg.fontFallback ?? this.fontFallback,
        seg.fontStyle ?? this.fontStyle,
        metrics,
      );
      if (!runs) out.push(seg);
      else
        for (const run of runs) out.push({ ...seg, content: run.text, fontFamily: run.fontFamily });
    }
    return remember(this.covered(this.emojiSpans(out, metrics), metrics));
  }

  /** Every emoji sequence the document draws as one emoji becomes a span of its own (`emoji-clusters`). */
  private emojiSpans(content: TextSegment[], metrics: FontMetrics): TextSegment[] {
    const drawsAsOne = metrics.drawsAsOneEmoji?.bind(metrics);
    if (!drawsAsOne) return content;
    let out: TextSegment[] | undefined;
    content.forEach((seg, i) => {
      const family = seg.fontFamily ?? this.fontFamily;
      const style = seg.fontStyle ?? this.fontStyle;
      const pieces = splitAtEmojiSequences(seg.content, (s) => drawsAsOne(s, family, style));
      if (!pieces && !out) return;
      out ??= content.slice(0, i);
      if (!pieces) out.push(seg);
      else for (const piece of pieces) out.push({ ...seg, content: piece });
    });
    return out ?? content;
  }

  /**
   * Drops or substitutes whatever the RESOLVED font cannot draw. Runs last, after the fallback stack
   * has had its say, and before anything is measured - a character removed at draw time only would
   * make the measured line and the drawn one disagree. A font that draws everything gets its input
   * back unchanged, so an ordinary document is byte-identical.
   */
  private covered(content: TextSegment[], metrics: FontMetrics): TextSegment[] {
    // Collected over every span: the element is reported once, with everything it lost, on the page it
    // is laid out on - not here, which may be measuring it for an earlier page.
    const lost: number[] = [];
    const covered = content.map((seg) => {
      const { text, dropped } = coverText(
        seg.content,
        seg.fontFamily ?? this.fontFamily,
        seg.fontStyle ?? this.fontStyle,
        metrics,
      );
      lost.push(...dropped);
      return text === seg.content ? seg : { ...seg, content: text };
    });
    this.lostGlyphs = [...new Set(lost)];
    return covered;
  }

  /** The content as spans, with `text-transform` applied, and nothing else. */
  private recased(): TextSegment[] {
    // A string is one span: from here on, measuring, breaking and drawing know only spans.
    const spans: TextSegment[] =
      typeof this.content === "string" ? [{ content: this.content }] : this.content;
    const transformOf = (seg: TextSegment) => seg.textTransform ?? this.textTransform;
    if (spans.every((seg) => transformOf(seg) === "none")) return spans;
    // The capitalisation state runs THROUGH the spans: `span("hel") + span("lo")` is one word.
    let atWordStart = true;
    return spans.map((seg) => {
      const done = applyTextTransform(seg.content, transformOf(seg), atWordStart);
      atWordStart = done.atWordStart;
      return done.text === seg.content ? seg : { ...seg, content: done.text };
    });
  }

  private lineOptions(): LineOptions {
    return {
      wordSpacing: this.wordSpacing,
      indent: this.textIndent,
      splitting: { breakWord: this.breakWord, hyphenate: this.hyphenate },
      ligatures: this.ligatures,
      // Justified lines may be squeezed to keep a word; every other alignment gets no slack.
      shrink: this.textAlignment === HorizontalAlignment.justify ? MAX_SPACE_SHRINK : 0,
      shownLines: this.shownLines,
    };
  }

  private applyStyle(ts: ResolvedTextStyle): void {
    this.fontSize = this.rawFontSize ?? ts.fontSize;
    this.fontFamily = this.rawFontFamily ?? ts.fontFamily;
    this.fontStyle = this.rawFontStyle ?? ts.fontStyle;
    this.color = this.rawColor ?? ts.color;
    this.textAlignment = this.rawTextAlignment ?? ts.textAlignment;
    this.lineHeight = this.rawLineHeight ?? ts.lineHeight;
    this.underline = this.rawUnderline ?? ts.underline;
    this.strikethrough = this.rawStrikethrough ?? ts.strikethrough;
    this.skipInk = this.rawSkipInk ?? ts.skipInk;
    this.letterSpacing = this.rawLetterSpacing ?? ts.letterSpacing;
    this.direction = this.rawDirection ?? ts.direction;
    this.fontFallback = this.rawFontFallback ?? ts.fontFallback;
    this.textTransform = this.rawTextTransform ?? ts.textTransform;
    this.wordSpacing = this.rawWordSpacing ?? ts.wordSpacing;
    this.textIndent = this.rawTextIndent ?? ts.textIndent;
    this.breakWord = this.rawBreakWord ?? ts.breakWord;
    this.ligatures = this.rawLigatures ?? ts.ligatures;
    this.hyphenate = this.rawHyphenate ?? ts.hyphenate;
  }

  /**
   * Splits the paragraph at line boxes (Slice 1). The lines that fit in `maxHeight` stay;
   * the rest become a remainder `TextElement` re-wrapped on the next page. If not even one
   * line fits, nothing is forced here - the caller (the container) decides whether to move
   * the whole element on for progress.
   */
  fragment(maxHeight: number, width: number, ctx: LayoutContext): FragmentResult {
    this.resolveStyle(ctx);
    const content = this.display(ctx.metrics);
    // The SAME knobs measuring and drawing break with (`textHeight`, the renderer), or this
    // would cut a paragraph at a line count it is never drawn with. Each line's height comes from
    // the fonts on it, so lines are packed by their cumulative height.
    const defaults = this.segmentDefaults();
    const lines = this.linesAt(width, ctx);

    let used = 0;
    let packed = 0;
    for (const line of lines) {
      const lineBox = lineBoxForSegmentLine(line, defaults, ctx.metrics, this.lineHeight).height;
      if (used + lineBox > maxHeight) break;
      used += lineBox;
      packed++;
    }
    const fittedLineCount = adjustForOrphansWidows(packed, lines.length, this.breakRule());

    if (fittedLineCount <= 0) return { fitted: null, remainder: this };
    if (fittedLineCount >= lines.length) return { fitted: this, remainder: null };

    // A piece is a window onto the SAME text, not the lines glued back together: the first page draws
    // the first lines of the whole paragraph (broken exactly as here, same text, same width), and the
    // next one continues from where its first line starts in the source - inside its span, keeping
    // that span's style. Hard breaks, a word split over the break and the justified last line on the
    // page all survive that way. A continuation is no longer the paragraph's FIRST line, so it
    // carries no indent; whatever is left of a line cap goes with it.
    const { segment, offset } = lines[fittedLineCount]!.start;
    const rest = [
      { ...content[segment]!, content: content[segment]!.content.slice(offset) },
      ...content.slice(segment + 1),
    ];
    const fitted = this.cloneWithContent(content, this.textIndent, { shownLines: fittedLineCount });
    // The piece is cut from already-covered text, so it would find nothing missing itself.
    fitted.lostBefore = [...this.lostBefore, ...this.lostGlyphs];
    return {
      fitted,
      remainder: this.cloneWithContent(rest, 0, {
        maxLines: this.maxLines === undefined ? undefined : this.maxLines - fittedLineCount,
      }),
    };
  }

  /** How the text is broken: the knobs `textHeight` and the renderer pass too. */
  private segmentDefaults(): SegmentDefaults {
    return {
      fontFamily: this.fontFamily,
      fontSize: this.fontSize,
      fontStyle: this.fontStyle,
      letterSpacing: this.letterSpacing,
      ...this.lineOptions(),
    };
  }

  /** The orphan/widow minimums for this paragraph; unset means the CSS default of 2 lines each. */
  private breakRule(): OrphanWidowRule {
    return {
      orphans: this.orphans ?? DEFAULT_ORPHANS,
      widows: this.widows ?? DEFAULT_WIDOWS,
    };
  }

  // A copy carrying the same style but different (already-wrapped) content. Re-wrapping at
  // the same width reproduces exactly those lines (greedy is deterministic).
  private cloneWithContent(
    content: TextSegment[],
    indent = this.textIndent,
    piece: { shownLines?: number; maxLines?: number } = {},
  ): TextElement {
    return new TextElement({
      // Cut from `display()`, already recased - a span's own transform too.
      content: content.map((seg) =>
        (seg.textTransform ?? "none") === "none" ? seg : { ...seg, textTransform: "none" },
      ),
      fontSize: this.fontSize,
      fontFamily: this.fontFamily,
      fontStyle: this.fontStyle,
      color: this.color,
      textAlignment: this.textAlignment,
      maxLines: piece.maxLines ?? this.maxLines,
      orphans: this.orphans,
      widows: this.widows,
      overflow: this.overflow,
      lineHeight: this.lineHeight,
      underline: this.underline,
      strikethrough: this.strikethrough,
      skipInk: this.skipInk,
      letterSpacing: this.letterSpacing,
      direction: this.direction,
      wordSpacing: this.wordSpacing,
      textIndent: indent,
      role: this.role,
      fontFallback: this.fontFallback,
      // Already recased: `capitalize` again would capitalise the half of a word continued on the next
      // page.
      textTransform: "none",
      breakWord: this.breakWord,
      hyphenate: this.hyphenate,
      ligatures: this.ligatures,
      shownLines: piece.shownLines,
    }).asPieceOf(this); // a wrapped remainder is the SAME logical paragraph (one P across pages)
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    const { size, lines } = this.sizeWith(constraints, ctx);
    this.x = offset.x;
    this.y = offset.y;
    this.resolved = this.display(ctx.metrics);
    const lost = [...new Set([...this.lostBefore, ...this.lostGlyphs])];
    if (lost.length > 0) ctx.metrics.reportMissingGlyph?.(lost, this, pageOf(ctx));
    this.width = size.width;
    this.height = size.height;
    // A line with a piece that could not break is drawn past the edge - say so.
    const overrun = Math.max(0, ...lines.map((line) => line.overrun));
    if (constraints.hasBoundedWidth && overrun > 0.01) {
      diagnose(ctx.diagnostics, {
        code: "overflow-wide",
        severity: "warning",
        message:
          `A line of this Text runs ${Math.round(overrun)}pt past its ${Math.round(size.width)}pt; ` +
          "a word in it cannot break. Let it break (`breakWord`, `hyphenate`), make room, or clip " +
          'with a Box\'s `overflow: "hidden"`.',
        about: this,
        page: pageOf(ctx),
        fallback: "silent",
      });
    }
    // Top-left coordinates (y = top of the text box). The baseline offset and the
    // Y-flip are applied downstream (the line-builder positions baselines, the seam
    // flips to PDF), so the element stays coordinate-system-blind.
    return size;
  }

  /**
   * The size `calculateLayout` would take, without placing anything. Resolving the inherited style
   * and filling the memos below are its only writes, and both are a pure function of the context:
   * the same inputs leave the same state, which a later layout reads back unchanged.
   */
  /** A text's size reads only the width it may take: it wraps to it, and a height bound never changes
   *  the lines (a box that is too short cuts them, it does not reflow them). */
  protected override sizeInputs(constraints: BoxConstraints): BoxConstraints {
    return BoxConstraints.loose(constraints.maxWidth, Infinity);
  }

  protected override computeSize(constraints: BoxConstraints, ctx: LayoutContext): Size {
    return this.sizeWith(constraints, ctx).size;
  }

  /**
   * The one sizing path, for measuring and layout alike: a bounded width wraps to it (in a Column), an
   * unbounded one takes the natural single-line width (in a Row). The lines are what layout checks.
   * The style is resolved here, as drawing reads it.
   */
  /** The text broken at `width`: once per context and width, for measuring, layout and splitting. */
  private linesAt(width: number, ctx: LayoutContext): SegmentLine[] {
    return this.broken.get(ctx, width, () =>
      breakSegmentsIntoLines(
        this.display(ctx.metrics),
        this.segmentDefaults(),
        width,
        ctx.metrics,
        this.maxLines,
        this.overflow,
      ),
    );
  }

  private sizeWith(
    constraints: BoxConstraints,
    ctx: LayoutContext,
  ): { size: Size; lines: SegmentLine[] } {
    this.resolveStyle(ctx);
    const width = constraints.hasBoundedWidth
      ? constraints.maxWidth
      : this.naturalWidth(ctx.metrics);
    const defaults = this.segmentDefaults();
    const lines = this.linesAt(width, ctx);
    return {
      size: { width, height: linesHeight(lines, defaults, ctx.metrics, this.lineHeight) },
      lines,
    };
  }

  /** The unwrapped single-line width of the content (used when width is unbounded, e.g. inside a Row).
   *  Must match the breaker's one-line sum BIT for bit - it adds `width + (space + word)`, and the same
   *  numbers grouped differently drift by a sub-ULP, enough to wrap a text inside its own natural-width
   *  box. `singleLineWidth` is that sum. */
  private naturalWidth(metrics: FontMetrics): number {
    const defaults = this.segmentDefaults();
    // The FIRST line starts `textIndent` in, so an unbounded box has to be that much wider.
    const indent = Math.max(0, this.textIndent);
    return this.display(metrics).reduce((sum, seg) => {
      // The breaker's own sum, to the last bit - see `singleLineWidth`.
      const run = runStyleOf(seg, defaults);
      return (
        sum + singleLineWidth(seg.content, run.font, metrics, run.letterSpacing, run.wordSpacing)
      );
    }, indent);
  }

  /**
   * The widest piece of this text that cannot be broken - CSS's `min-content` width. A shrinking flex
   * parent floors the width it hands us here, so a squeezed paragraph stops at its longest word
   * instead of becoming one word per line.
   *
   * With `breakWord` on, the text may be cut anywhere, so the unbreakable piece is a single character -
   * the same reasoning CSS applies to `word-break: break-all`. With `hyphenate` it is the widest piece
   * between the hyphenator's points, its hyphen included.
   */
  override minIntrinsicMain(horizontal: boolean, ctx: LayoutContext): number {
    // Only the width is a question here: the height of a text is whatever its lines add up to, and a
    // column squeezing it vertically is the paginator's business, not the shrink pass's.
    if (!horizontal) return 0;
    this.resolveStyle(ctx);
    const metrics = ctx.metrics;
    // The run style is the FONT a piece is measured in: `ligatures` decides which glyphs are drawn and
    // therefore how wide it is. Leaving it out would measure a floor the drawing never matches.
    const defaults = this.segmentDefaults();
    const content = this.display(metrics);
    // Hyphenation points come from the whole word, across spans, as the breaker takes them.
    const hyphenation = spanHyphenation(content, (i) => hyphenatorOf(content[i]!, defaults));
    const widest = (segment: number, run: RunStyle): number => {
      const text = content[segment]!.content;
      // Split on the same boundaries the breaker uses - a hard break ends a line too, and so may a
      // hyphen inside a word. A run that may split its words may split them anywhere.
      let pieces: string[];
      if (run.splitting.breakWord) pieces = cuttableUnits(text);
      else {
        pieces = [];
        let at = 0;
        for (const word of text.split(/[ \n]/)) {
          const own = hyphenPieces(word, hyphenation.within(segment, at, word.length));
          // A point at the span's end, the word going on in the next: this piece ends in a hyphen.
          if (hyphenation.at(segment, at + word.length)) own[own.length - 1] += HYPHEN;
          pieces.push(...own);
          at += word.length + 1;
        }
      }
      return pieces.reduce(
        (max, piece) => Math.max(max, runAdvance(metrics, piece, run.font, run.letterSpacing)),
        0,
      );
    };
    // Segments join without a space, so a piece may straddle two of them; taking the widest piece per
    // segment can therefore UNDER-estimate. That errs towards squeezing a little too far, which lands
    // back on the old overflow behaviour rather than on something new.
    return content.reduce((max, seg, i) => Math.max(max, widest(i, runStyleOf(seg, defaults))), 0);
  }

  override getProps() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      fontSize: this.fontSize,
      fontFamily: this.fontFamily,
      fontStyle: this.fontStyle,
      color: this.color,
      content: this.content,
      /** The content as it is measured and drawn: spans, recased, split by font, drawable glyphs only. */
      spans: this.resolved ?? this.display(),
      /** How the text is broken - the settings it is measured with, so drawing breaks it the same. */
      breaking: this.segmentDefaults(),
      textAlignment: this.textAlignment,
      maxLines: this.maxLines,
      orphans: this.orphans,
      widows: this.widows,
      overflow: this.overflow,
      lineHeight: this.lineHeight,
      underline: this.underline,
      strikethrough: this.strikethrough,
      skipInk: this.skipInk,
      letterSpacing: this.letterSpacing,
      direction: this.direction,
      wordSpacing: this.wordSpacing,
      textIndent: this.textIndent,
      breakWord: this.breakWord,
      ligatures: this.ligatures,
      hyphenate: this.hyphenate,
      role: this.role,
      shownLines: this.shownLines,
    };
  }
}

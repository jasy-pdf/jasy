import type { FieldAlign, FieldStyle } from "./field.ts";
import { escPdf, num2, pdfColor } from "./pdf.ts";
import { PdfBackend, type PaintResources } from "../renderer/pdf-backend.ts";
import { colorGlyphNodes } from "../renderer/color-glyph.ts";
import type { FieldLine, FieldPiece } from "./field-text.ts";

type EmojiPiece = Extract<FieldPiece, { emoji: object }>;

/**
 * The font an appearance draws its text in: its resource name inside the appearance stream's own
 * /Resources, and how a string becomes a `Tj` operand in it. One object, so the caller that picks the
 * font also decides its encoding - a WinAnsi literal for Helvetica, glyph ids for an embedded font.
 */
export interface FaceFont {
  res: string;
  encode(text: string): string;
}

/** The standard Helvetica (`/Helv`) a field's /DA names: WinAnsi literal strings. */
export const HELV: FaceFont = { res: "Helv", encode: (text) => `(${escPdf(text)})` };

// Appearance streams (/AP): the actual drawn content of a field's box, in the field's OWN coordinate
// space (bottom-left origin, [0 0 w h]). Shared between CREATE (bake the field's look now) and, later,
// FILL-existing (regenerate a field's look after setting its value). This is why it is its own module.

/** Draw the field box: background fill + border stroke, inset so the stroke stays inside the BBox. */
function box(w: number, h: number, style: FieldStyle): string {
  const ops: string[] = [];
  if (style.background) ops.push(`${pdfColor(style.background)} rg 0 0 ${num2(w)} ${num2(h)} re f`);
  if (style.border && style.borderWidth > 0) {
    const bw = style.borderWidth;
    const i = bw / 2;
    ops.push(
      `${pdfColor(style.border)} RG ${num2(bw)} w ${num2(i)} ${num2(i)} ${num2(w - bw)} ${num2(h - bw)} re S`,
    );
  }
  return ops.join("\n");
}

/** The unchecked appearance: just the box. */
export function checkboxOff(w: number, h: number, style: FieldStyle): string {
  return box(w, h, style);
}

/** The checked appearance: the box plus a vector checkmark (font-free, so it renders everywhere). */
export function checkboxOn(w: number, h: number, style: FieldStyle): string {
  const lw = Math.max(1, Math.min(w, h) * 0.12);
  // A tick: down-stroke to the low point, then up-stroke to the high point. Round caps/joins (2 J / 1 j).
  const p = (fx: number, fy: number) => `${num2(fx * w)} ${num2(fy * h)}`;
  const tick =
    `${pdfColor(style.color)} RG ${num2(lw)} w 2 J 1 j ` +
    `${p(0.22, 0.52)} m ${p(0.42, 0.3)} l ${p(0.78, 0.74)} l S`;
  return `${box(w, h, style)}\n${tick}`;
}

// A circle path (4 cubic-bezier arcs, kappa = 0.5523) around (cx, cy) with radius r. Not stroked/filled -
// the caller appends `S` (stroke) or `f` (fill).
function circlePath(cx: number, cy: number, r: number): string {
  const k = 0.5523 * r;
  const n = num2;
  return (
    `${n(cx + r)} ${n(cy)} m ` +
    `${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c ` +
    `${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c ` +
    `${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c ` +
    `${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c`
  );
}

/** The ring of a radio button (the outline), in [0 0 w h]. */
function radioRing(w: number, h: number, style: FieldStyle): string {
  const r = Math.min(w, h) / 2;
  const bw = style.borderWidth > 0 ? style.borderWidth : 1;
  const ops: string[] = [];
  if (style.background)
    ops.push(`${pdfColor(style.background)} rg ${circlePath(w / 2, h / 2, r)} f`);
  const stroke = style.border ?? style.color;
  ops.push(`${pdfColor(stroke)} RG ${num2(bw)} w ${circlePath(w / 2, h / 2, r - bw / 2)} S`);
  return ops.join("\n");
}

/** An unselected radio button: just the ring. */
export function radioOff(w: number, h: number, style: FieldStyle): string {
  return radioRing(w, h, style);
}

/** A selected radio button: the ring plus a filled inner dot. */
export function radioOn(w: number, h: number, style: FieldStyle): string {
  const r = Math.min(w, h) / 2;
  const dot = `${pdfColor(style.color)} rg ${circlePath(w / 2, h / 2, r * 0.45)} f`;
  return `${radioRing(w, h, style)}\n${dot}`;
}

/**
 * A push button's face: the box plus its caption, centred. The caller measures the caption (this module
 * stays free of font metrics and the writer) and passes `capHeight` as an em fraction; the baseline is
 * placed so the CAPITALS sit optically centred, not the em box. `font` is the face's own font.
 */
export function pushButtonFace(
  w: number,
  h: number,
  style: FieldStyle,
  caption: FieldLine | undefined,
  capHeight: number,
  font: FaceFont,
  size: number,
  paint: PaintResources,
): string {
  // Baseline placed so the CAPITALS sit optically centred in the box, not the em square.
  const y = (h - capHeight * size) / 2;
  const caption_ = caption ? centredText(w, h, style, caption, y, font, size, paint) : "";
  return `${box(w, h, style)}\n${caption_}`;
}

/** One centred, clipped line inside a field box. Clipping means an over-long caption is cut at the
 *  border instead of bleeding across the page. Shared by the push button and the signature placeholder. */
function centredText(
  w: number,
  h: number,
  style: FieldStyle,
  line: FieldLine,
  baselineY: number,
  font: FaceFont,
  size: number,
  paint: PaintResources,
): string {
  let at = 0; // where the last `Td` put the pen
  const ops = inLineOrder(
    [{ pieces: line.pieces, x: (w - line.width) / 2, y: baselineY }],
    " ",
    (x, y, first) => {
      const move = first ? `${num2(x)} ${num2(y)} Td` : `${num2(x - at)} 0 Td`;
      at = x;
      return move;
    },
    style,
    size,
    font,
    paint,
  );
  return `q 0 0 ${num2(w)} ${num2(h)} re W n ${ops} Q`;
}

/**
 * An EMPTY signature field: the box, a signing rule across the lower third, and an optional hint centred
 * just above it. This is the placeholder look - once someone actually signs, the signing tool replaces
 * this appearance with its own.
 */
export function signatureFace(
  w: number,
  h: number,
  style: FieldStyle,
  label: FieldLine | undefined,
  font: FaceFont,
  size: number,
  paint: PaintResources,
): string {
  const ruleY = h * 0.3;
  const inset = w * 0.08;
  const stroke = style.border ?? style.color;
  const rule =
    `${pdfColor(stroke)} RG ${num2(Math.max(0.5, style.borderWidth * 0.75))} w ` +
    `${num2(inset)} ${num2(ruleY)} m ${num2(w - inset)} ${num2(ruleY)} l S`;
  const hint = label ? centredText(w, h, style, label, ruleY + 6, font, size, paint) : "";
  return `${box(w, h, style)}\n${rule}\n${hint}`;
}

// Horizontal padding inside a field box, on top of the border - the same small inset Acrobat leaves so
// the value does not touch the frame.
const FIELD_PAD = 2;
// A list box highlights its selected rows. Viewers each pick their own colour; once we bake the
// appearance WE decide, and this light blue is the familiar selection tint.
const SELECTION_TINT = "0.60 0.75 0.95";

/**
 * The size a field draws its value at. `0` in `/DA` is the PDF convention for "auto, fit the box", and
 * both paths - creating a field and filling one - have to resolve it the SAME way, or the same field
 * comes out at two different sizes depending on which one touched it last.
 */
export function fieldDrawSize(
  fontSize: number,
  height: number,
  borderWidth: number,
  capHeight: number,
): number {
  if (fontSize > 0) return fontSize;
  const available = height - 2 * (2 + borderWidth);
  return Math.max(4, Math.min(12, (available * 0.7) / (capHeight || 0.7)));
}

/** Where a line of `width` starts, given the box, its padding and the requested alignment. */
function alignX(boxWidth: number, pad: number, width: number, align: FieldAlign = "left"): number {
  if (align === "center") return (boxWidth - width) / 2;
  if (align === "right") return boxWidth - pad - width;
  return pad;
}

/**
 * `BT … ET` for absolutely-placed lines. `Tm` (not `Td`) so each line's position is independent.
 *
 * Field text is drawn UNKERNED (a plain `Tj`, never a `TJ` array), even though ordinary document text
 * kerns by default. That is deliberate: the moment someone clicks into a field, the viewer regenerates
 * this appearance from `/DA` - and viewers do not kern field text. Kerning here would make the value
 * visibly shift on first click. The measurement matches: `getStringWidth` is the plain glyph sum, so
 * measured still equals drawn.
 */
function textBlock(
  lines: Array<{ pieces: FieldPiece[]; x: number; y: number }>,
  style: FieldStyle,
  size: number,
  font: FaceFont,
  paint: PaintResources,
): string {
  const tm = (x: number, y: number) => `1 0 0 1 ${num2(x)} ${num2(y)} Tm`;
  return inLineOrder(lines, "\n", tm, style, size, font, paint);
}

/**
 * Lines of pieces painted in the order they read: text in `BT … ET` blocks and a color emoji between
 * two of them, so a glyph that overlaps its neighbor is covered by it as on the page. `place` positions
 * a text piece; `first` says it opens a block, whose text matrix starts over.
 */
function inLineOrder(
  lines: Array<{ pieces: FieldPiece[]; x: number; y: number }>,
  sep: string,
  place: (x: number, y: number, first: boolean) => string,
  style: FieldStyle,
  size: number,
  font: FaceFont,
  paint: PaintResources,
): string {
  const blocks: string[] = [];
  let current = font.res;
  let opened = current; // the font the open block starts in
  let runs: string[] = [];
  let emoji = "";
  const endText = () => {
    if (runs.length === 0) return;
    const head = `BT /${opened} ${num2(size)} Tf ${pdfColor(style.color)} rg`;
    blocks.push(`${head}${sep}${runs.join(sep)}${sep}ET`);
    runs = [];
  };
  const endEmoji = () => {
    if (emoji) blocks.push(emoji.trimEnd());
    emoji = "";
  };
  for (const line of lines) {
    let x = line.x;
    for (const piece of line.pieces) {
      if (piece.emoji) {
        endText();
        emoji += emojiOps(piece, x, line.y, size, style, paint);
      } else {
        endEmoji();
        if (runs.length === 0) opened = current;
        const res = piece.font.face.res;
        const tf = res === current ? "" : `/${res} ${num2(size)} Tf `;
        current = res;
        const glyphs = piece.font.face.encode(piece.text);
        runs.push(`${tf}${place(x, line.y, runs.length === 0)} ${glyphs} Tj`);
      }
      x += piece.width;
    }
  }
  endText();
  endEmoji();
  return blocks.join(sep);
}

/**
 * A color emoji, its pen at `x` on the baseline `y` of the field's own space: the layers `Text` draws,
 * painted with resources the face carries itself.
 */
function emojiOps(
  piece: EmojiPiece,
  x: number,
  y: number,
  size: number,
  style: FieldStyle,
  paint: PaintResources,
): string {
  const { font, glyph } = piece.emoji;
  // Laid out top-down against a page of height 0, so the flip lands it at `y`, upright.
  const nodes = colorGlyphNodes(font, font.getColorGlyph(glyph) ?? [], x, -y, size, style.color);
  return PdfBackend.flipY(nodes, 0)
    .map((node) => (node.type === "path" ? PdfBackend.serializePath(node, paint) : ""))
    .join("");
}

/** Everything a field draws is clipped to its own box, so a long value is cut at the frame rather than
 *  bleeding across the page. */
function clipped(w: number, h: number, ops: string): string {
  return `q 0 0 ${num2(w)} ${num2(h)} re W n\n${ops}\nQ`;
}

/**
 * A text field's value, baked. `lines` is already wrapped (one entry for a single-line field). A
 * single line sits optically centred; a multi-line field stacks from the top, both measured off the
 * font's cap height rather than a guessed ratio.
 */
export function textFieldFace(
  w: number,
  h: number,
  style: FieldStyle,
  lines: FieldLine[],
  capHeight: number,
  size: number,
  font: FaceFont,
  multiline: boolean,
  paint: PaintResources,
  align: FieldAlign = "left",
): string {
  const face = box(w, h, style);
  if (lines.length === 0) return face;
  const pad = FIELD_PAD + style.borderWidth;
  const lineHeight = size * 1.15;
  const placed = lines.map((l, i) => ({
    pieces: l.pieces,
    x: alignX(w, pad, l.width, align),
    // Multi-line: the first line's capitals start one cap-height below the top inset, then step down.
    // Single line: centre the capitals in the box.
    y: multiline ? h - pad - capHeight * size - i * lineHeight : (h - capHeight * size) / 2,
  }));
  return `${face}\n${clipped(w, h, textBlock(placed, style, size, font, paint))}`;
}

/**
 * A list box, baked: the visible options stacked from the top, with a highlight behind the selected
 * ones. A combo box (dropdown) uses `textFieldFace` instead - it shows only its current value.
 */
export function listBoxFace(
  w: number,
  h: number,
  style: FieldStyle,
  lines: FieldLine[],
  capHeight: number,
  size: number,
  font: FaceFont,
  paint: PaintResources,
  align: FieldAlign = "left",
): string {
  const pad = FIELD_PAD + style.borderWidth;
  const lineHeight = size * 1.15;
  const rowTop = (i: number) => h - pad - (i + 1) * lineHeight;
  // Highlights first, so the text sits on top of them.
  const highlights = lines
    .map((l, i) =>
      l.selected
        ? `${SELECTION_TINT} rg ${num2(pad / 2)} ${num2(rowTop(i))} ${num2(w - pad)} ${num2(lineHeight)} re f`
        : "",
    )
    .filter(Boolean)
    .join("\n");
  const placed = lines.map((l, i) => ({
    pieces: l.pieces,
    x: alignX(w, pad, l.width, align),
    // Baseline inside the row: lift it off the row bottom by the slack under the capitals.
    y: rowTop(i) + (lineHeight - capHeight * size) / 2,
  }));
  const inner = [highlights, textBlock(placed, style, size, font, paint)]
    .filter(Boolean)
    .join("\n");
  return `${box(w, h, style)}\n${clipped(w, h, inner)}`;
}

import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { FontStyle } from "../common/font-style.ts";
import {
  checkboxOff,
  checkboxOn,
  fieldDrawSize,
  listBoxFace,
  radioOff,
  radioOn,
  textFieldFace,
} from "../forms/appearance.ts";
import {
  coverFieldSpans,
  fieldLine,
  fieldLines,
  type FaceFonts,
  type FieldLine,
} from "../forms/field-text.ts";
import type { PaintResources } from "../renderer/pdf-backend.ts";
import type { FieldAlign, FieldStyle } from "../forms/field.ts";
import { Color } from "../common/color.ts";
import type { PdfDocument } from "./document.ts";
import type { ReadField } from "./acroform-reader.ts";
import { get, isDict, isString, numberOf, type PdfObject } from "./objects.ts";
import { latin1FromBytes } from "../utils/bytes.ts";

/**
 * Re-drawing a field's appearance after its value changed.
 *
 * A widget's appearance is a picture of its value. Change the value and the picture is wrong - which is
 * why filling used to DROP it and ask the viewer to redraw (`/NeedAppearances`). That works, but it hands
 * control of how the value looks to whatever program opens the file, and it leaves the field invisible in
 * anything that does not honour the flag. Baking it is what jasy does when it CREATES a field; there is
 * no reason the edit side should be different.
 *
 * The face builders in `forms/appearance.ts` need nothing from the writer - plain numbers, a style and
 * pre-measured lines - so the only pieces to bring are the font metrics and the widget's own style, and
 * the latter is readable straight out of the file: `/DA` for size and colour, `/MK` for the border and
 * background, `/Q` for alignment, `/Ff` for multiline.
 */

const FF_MULTILINE = 1 << 12;
const FF_PASSWORD = 1 << 13;
const FF_COMBO = 1 << 17;

/**
 * Font metrics for measuring. Created per call rather than kept in a module-level variable: jasy has no
 * global object manager by design (a shared one caused the mixed-page-size bug), and a reader that holds
 * mutable state at module scope would quietly reintroduce it.
 */
export function fontMetrics(): PDFObjectManager {
  const om = new PDFObjectManager();
  om.registerFont("Helvetica", FontStyle.Normal, "Helvetica");
  return om;
}

/** `[r g b]` in 0..1, as `/MK` writes colours. An empty array means "none". */
function colorOf(raw: PdfObject | undefined): Color | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const n = raw.map((x) => (typeof x === "number" ? x : 0));
  if (n.length === 1) return new Color(n[0] * 255, n[0] * 255, n[0] * 255); // grey
  if (n.length >= 3) return new Color(n[0] * 255, n[1] * 255, n[2] * 255);
  return undefined;
}

/**
 * The bits of `/DA` we need: the font size and the fill colour.
 *
 * `/DA` is a content-stream fragment, not a dictionary - `"/Helv 12 Tf 0 0 0 rg"`. Size `0` is the PDF
 * convention for "auto, fit the box", which is what a viewer would do; we resolve it the same way the
 * writer does when it bakes.
 */
function fromDA(da: string | undefined): { size: number; color: Color } {
  let size = 0;
  let color = new Color(0, 0, 0);
  if (da) {
    const tf = /(-?[\d.]+)\s+Tf/.exec(da);
    if (tf) size = Number(tf[1]);
    const rg = /(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+rg/.exec(da);
    const g = /(-?[\d.]+)\s+g\b/.exec(da);
    if (rg) color = new Color(Number(rg[1]) * 255, Number(rg[2]) * 255, Number(rg[3]) * 255);
    else if (g) color = new Color(Number(g[1]) * 255, Number(g[1]) * 255, Number(g[1]) * 255);
  }
  return { size, color };
}

/** What the widget says about how it should look. Missing entries fall back to the sober defaults. */
export interface WidgetLook {
  width: number;
  height: number;
  style: FieldStyle;
  align: FieldAlign;
  multiline: boolean;
  password: boolean;
  /** The `/DA` it inherits, as written - a font handed to `fillForm` takes its place in it. */
  da?: string;
}

export function readLook(
  doc: PdfDocument,
  widget: PdfObject | undefined,
  field: ReadField,
): WidgetLook | undefined {
  const rect = doc.lookup(widget, "Rect");
  if (!Array.isArray(rect) || rect.length < 4) return undefined;
  const n = rect.map((x) => (typeof x === "number" ? x : NaN));
  if (n.some(Number.isNaN)) return undefined;
  const width = Math.abs(n[2] - n[0]);
  const height = Math.abs(n[3] - n[1]);

  // /DA may be on the widget, the field, or the form - it is inheritable.
  const daOf = (o: PdfObject | undefined) => {
    const v = doc.lookup(o, "DA");
    return isString(v) ? latin1FromBytes(v.bytes) : undefined;
  };
  const acro = doc.lookup(doc.catalog, "AcroForm");
  const da =
    daOf(widget) ??
    (field.objNum !== undefined ? daOf(doc.getObject(field.objNum)) : undefined) ??
    daOf(acro);
  const { size, color } = fromDA(da);

  const mk = doc.resolve(get(widget, "MK"));
  const border = isDict(mk) ? colorOf(doc.lookup(mk, "BC")) : undefined;
  const background = isDict(mk) ? colorOf(doc.lookup(mk, "BG")) : undefined;
  const bs = doc.resolve(get(widget, "BS"));
  const borderWidth = border ? (numberOf(isDict(bs) ? doc.lookup(bs, "W") : undefined) ?? 1) : 0;

  // /Q is inheritable in the same chain as /DA: widget, then field, then the form.
  const q =
    numberOf(doc.lookup(widget, "Q")) ??
    (field.objNum !== undefined
      ? numberOf(doc.lookup(doc.getObject(field.objNum), "Q"))
      : undefined) ??
    numberOf(doc.lookup(acro, "Q")) ??
    0;
  return {
    width,
    height,
    style: { border, background, color, fontSize: size, borderWidth },
    align: q === 1 ? "center" : q === 2 ? "right" : "left",
    multiline: (field.flags & FF_MULTILINE) !== 0,
    password: (field.flags & FF_PASSWORD) !== 0,
    da,
  };
}

/** The auto-size a viewer would pick: fit the cap height into the box, clamped to something readable. */
function drawSize(look: WidgetLook, capHeight: number): number {
  return fieldDrawSize(look.style.fontSize, look.height, look.style.borderWidth, capHeight);
}

/**
 * The content stream for a text or choice field showing `value`, and the BBox it is drawn in, plus the
 * code points no font could draw (left out of the drawing) and the families it drew in. `fonts` are
 * the field's own font and its fallback, `paint` what its emoji paint with. Returns `undefined` for a
 * kind we do not draw (a button keeps its own state pictures).
 */
export function bakeAppearance(
  look: WidgetLook,
  field: ReadField,
  value: string | undefined,
  values: string[] | undefined,
  metrics: PDFObjectManager,
  fonts: FaceFonts,
  paint: PaintResources,
):
  | {
      content: string;
      bbox: [number, number, number, number];
      dropped: number[];
      families: Set<string>;
    }
  | undefined {
  if (field.type !== "Tx" && field.type !== "Ch") return undefined;
  const om = metrics;
  const font = fonts.faces[0]!;
  const dropped: number[] = [];
  const spans = (text: string, multiline = false) => {
    const covered = coverFieldSpans(text, fonts, om, multiline);
    dropped.push(...covered.dropped);
    return covered.spans;
  };
  const { capHeight } = om.getFontDecoration(font.family, font.style);
  const size = drawSize(look, capHeight);
  const innerWidth = Math.max(1, look.width - 2 * (2 + look.style.borderWidth));

  let content: string;
  let lines: FieldLine[];
  // The combo flag says dropdown or list box; a tall dropdown is still a dropdown.
  if (field.type === "Ch" && field.options && (field.flags & FF_COMBO) === 0) {
    // A list box draws every option, with the selected ones highlighted.
    const chosen = new Set(values ?? (value !== undefined ? [value] : []));
    lines = field.options.map((o) => ({
      ...fieldLine(spans(o.label), fonts, size, om),
      selected: chosen.has(o.value),
    }));
    content = listBoxFace(
      look.width,
      look.height,
      look.style,
      lines,
      capHeight,
      size,
      font.face,
      paint,
    );
  } else {
    // A choice stores an EXPORT value but shows its label - "DE" in /V, "Germany" on screen.
    const display =
      field.type === "Ch" ? (field.options?.find((o) => o.value === value)?.label ?? value) : value;
    const shown = spans(
      look.password ? "•".repeat([...(display ?? "")].length) : (display ?? ""),
      look.multiline,
    );
    lines = fieldLines(shown, fonts, size, innerWidth, om, look.multiline);
    content = textFieldFace(
      look.width,
      look.height,
      look.style,
      lines,
      capHeight,
      size,
      font.face,
      look.multiline,
      paint,
      look.align,
    );
  }
  const families = new Set([font.family]);
  for (const line of lines) for (const p of line.pieces) if (p.font) families.add(p.font.family);
  return { content, bbox: [0, 0, look.width, look.height], dropped, families };
}

/**
 * The two state pictures a check box or radio button needs, for a widget that ships none at all.
 *
 * A button's `/AP /N` is a dictionary of STATES, not a picture of a value, so an existing one stays
 * valid however often the value changes - this is only for the producers that write none (PDFKit,
 * react-pdf) and leave every box empty until a viewer redraws it. `on` is the export name the widget
 * switches to.
 */
export function bakeButtonStates(
  look: WidgetLook,
  on: string,
  radio: boolean,
): { on: string; off: string; bbox: [number, number, number, number]; state: string } {
  const w = look.width;
  const h = look.height;
  return {
    on: radio ? radioOn(w, h, look.style) : checkboxOn(w, h, look.style),
    off: radio ? radioOff(w, h, look.style) : checkboxOff(w, h, look.style),
    bbox: [0, 0, w, h],
    state: on,
  };
}

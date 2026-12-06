import type { FontStyle } from "../common/font-style.ts";
import type { FontIndexes, PDFObjectManager } from "../utils/pdf-object-manager.ts";
import type { FormFieldNode } from "../ir/display-list.ts";

import { NORMAL_STYLE, escName, num2, pdfColor } from "./pdf.ts";
import {
  type FaceFont,
  HELV,
  checkboxOff,
  checkboxOn,
  listBoxFace,
  pushButtonFace,
  radioOff,
  radioOn,
  signatureFace,
  fieldDrawSize,
  textFieldFace,
} from "./appearance.ts";
import {
  type FaceFonts,
  type FieldLine,
  coverFieldSpans,
  coverFieldText,
  fieldLine,
  fieldLines,
} from "./field-text.ts";
import { PaintRegistry } from "../utils/paint-registry.ts";
import type { TextSegment } from "../elements/text-element.ts";
import type { ButtonAction, ChoiceSpec, FieldAlign, FieldStyle, FormFieldSpec } from "./field.ts";

// AcroForm field flags (/Ff), by 1-based bit position per the PDF spec.
const FF_READ_ONLY = 1 << 0; // bit 1
const FF_REQUIRED = 1 << 1; // bit 2: must be filled in before the form is submitted
const FF_MULTILINE = 1 << 12; // bit 13 (text)
const FF_PASSWORD = 1 << 13; // bit 14 (text)
const FF_NO_TOGGLE_OFF = 1 << 14; // bit 15 (button): clicking the selected radio does not clear it
const FF_RADIO = 1 << 15; // bit 16 (button): the group's kids are mutually exclusive
const FF_PUSHBUTTON = 1 << 16; // bit 17 (button): a click target with no value
const FF_COMBO = 1 << 17; // bit 18 (choice): a dropdown, not a list box
const FF_EDIT = 1 << 18; // bit 19 (choice): a combo whose value may be typed, not only picked
const FF_MULTI_SELECT = 1 << 21; // bit 22 (choice): a list box that allows several selections

/** The `/MK` (appearance characteristics) + `/BS` (border style) shared by every widget: the box border
 *  colour + fill + width. `extraMK` adds field-specific entries (a push button's `/CA` caption) to the
 *  SAME /MK dict. Empty when the field has neither a border, a background nor an extra entry. */
function boxChrome(node: FormFieldNode, extraMK = ""): string {
  const { style } = node;
  const mk: string[] = [];
  if (extraMK) mk.push(extraMK);
  if (style.border) mk.push(`/BC [${pdfColor(style.border)}]`);
  if (style.background) mk.push(`/BG [${pdfColor(style.background)}]`);
  let out = mk.length ? ` /MK << ${mk.join(" ")} >>` : "";
  if (style.border && style.borderWidth > 0)
    out += ` /BS << /W ${num2(style.borderWidth)} /S /S >>`;
  return out;
}

/** The annotation flags (/F). Bit 2 = Hidden, bit 3 = Print. A widget prints by default; `hidden`
 *  removes it from screen AND print, `print: false` keeps it on screen only. */
/** The fonts a baked appearance draws in: its own first, then the inherited fallback stack. */
interface AppearanceFont {
  family: string;
  style: FontStyle;
  face: FaceFont;
  fonts: FaceFonts;
  /** The `/Font` resource entry of each family, written only once a face draws in it. */
  entry(family: string): string;
  /** What the face draws of `text`, as spans per font; what no font draws is removed and reported, as
   *  in `Text`. Its line breaks stay only in a multiline field. */
  spans(text: string, multiline?: boolean): TextSegment[];
}

/** A widget in the structure tree (accessible tagging) names its slot in the ParentTree. */
function withStructParent(dict: string, structParent: number | undefined): string {
  return structParent === undefined
    ? dict
    : dict.replace(/^<< /, `<< /StructParent ${structParent} `);
}

function annotFlags(f: FormFieldSpec): number {
  if (f.hidden) return 2;
  return f.print === false ? 0 : 4;
}

/** The field flags every kind shares. */
function commonFlags(f: FormFieldSpec): number {
  return (f.readOnly ? FF_READ_ONLY : 0) | (f.required ? FF_REQUIRED : 0);
}

/** Quadding (/Q): 0 left (the default, so we omit it), 1 centre, 2 right. */
function quadding(align?: FieldAlign): string {
  if (align === "center") return " /Q 1";
  if (align === "right") return " /Q 2";
  return "";
}

function rectOf(node: FormFieldNode): string {
  return `[${num2(node.x)} ${num2(node.y)} ${num2(node.x + node.width)} ${num2(node.y + node.height)}]`;
}

/** A text field (/Tx). `apRef` is its baked appearance (the default); without one the field carries only
 *  /DA and the viewer draws the value itself (`fieldAppearances: false`). */
function buildTextWidget(
  node: FormFieldNode,
  daFont: string,
  om: PDFObjectManager,
  apRef?: number,
): string {
  const f = node.field;
  if (f.kind !== "text") throw new Error("buildTextWidget: not a text field");
  const parts = [`/Type /Annot /Subtype /Widget /FT /Tx`, `/T ${om.pdfString(f.name)}`];
  if (f.value !== undefined) parts.push(`/V ${om.pdfString(f.value)}`);
  if (f.tooltip !== undefined) parts.push(`/TU ${om.pdfString(f.tooltip)}`);
  let flags = commonFlags(f);
  if (f.multiline) flags |= FF_MULTILINE;
  if (f.password) flags |= FF_PASSWORD;
  if (flags) parts.push(`/Ff ${flags}`);
  if (f.maxLength !== undefined) parts.push(`/MaxLen ${f.maxLength}`);
  parts.push(`/Rect ${rectOf(node)} /F ${annotFlags(f)}${quadding(f.align)}`);
  parts.push(
    `/DA ${om.pdfString(`/${daFont} ${num2(node.style.fontSize)} Tf ${pdfColor(node.style.color)} rg`)}`,
  );
  if (apRef !== undefined) parts.push(`/AP << /N ${apRef} 0 R >>`);
  return `<< ${parts.join(" ")}${boxChrome(node)} >>`;
}

/** A checkbox (/Btn). Bakes its own /AP appearance streams for the on + off states, so the check is
 *  visible everywhere (print / headless / PDF-A), not only in viewers that honour /NeedAppearances. */
function buildCheckboxWidget(node: FormFieldNode, om: PDFObjectManager): string {
  const f = node.field;
  if (f.kind !== "checkbox") throw new Error("buildCheckboxWidget: not a checkbox");
  // Export values become Name tokens, so they are #XX-escaped, not string-escaped.
  const on = escName(f.onValue ?? "Yes");
  const state = f.checked ? on : "Off";
  const bbox = `[0 0 ${num2(node.width)} ${num2(node.height)}]`;
  // One Form XObject per state; the widget's /AS picks which one shows.
  const onRef = om.addFormXObject(bbox, checkboxOn(node.width, node.height, node.style));
  const offRef = om.addFormXObject(bbox, checkboxOff(node.width, node.height, node.style));

  const parts = [`/Type /Annot /Subtype /Widget /FT /Btn`, `/T ${om.pdfString(f.name)}`];
  if (f.tooltip !== undefined) parts.push(`/TU ${om.pdfString(f.tooltip)}`);
  if (commonFlags(f)) parts.push(`/Ff ${commonFlags(f)}`);
  parts.push(`/V /${state} /AS /${state}`);
  parts.push(`/Rect ${rectOf(node)} /F ${annotFlags(f)}`);
  parts.push(`/AP << /N << /${on} ${onRef} 0 R /Off ${offRef} 0 R >> >>`);
  // The check mark lives in ZapfDingbats. We bake the appearance ourselves, so this /DA is only read by
  // a viewer that REGENERATES (which /NeedAppearances asks for) - but then it needs it, and it needs the
  // matching /DR entry, or it silently draws an empty box.
  parts.push(`/DA ${om.pdfString(`/ZaDb 0 Tf ${pdfColor(node.style.color)} rg`)}`);
  return `<< ${parts.join(" ")}${boxChrome(node)} >>`;
}

/** What a choice field has selected. A multi-select box uses `values`; a single-select one uses `value`
 *  but tolerates a one-entry `values` - the two props are easy to confuse, and silently dropping the
 *  user's selection is worse than accepting either spelling. */
function choiceSelection(f: ChoiceSpec): string[] {
  if (f.multiSelect) return f.values ?? (f.value !== undefined ? [f.value] : []);
  if (f.value !== undefined) return [f.value];
  return f.values?.length ? [f.values[0]] : [];
}

/** A choice field (/Ch): a dropdown (combo) or list box. `apRef` is its baked appearance (the default);
 *  without one the viewer draws the selected value from /DA + /V. */
function buildChoiceWidget(
  node: FormFieldNode,
  daFont: string,
  om: PDFObjectManager,
  apRef?: number,
): string {
  const f = node.field;
  if (f.kind !== "choice") throw new Error("buildChoiceWidget: not a choice");
  // /Opt: each entry is [ (export) (display) ], so a label can differ from the stored value.
  const opt = f.options
    .map((o) => `[${om.pdfString(o.value)} ${om.pdfString(o.label ?? o.value)}]`)
    .join(" ");
  const parts = [
    `/Type /Annot /Subtype /Widget /FT /Ch`,
    `/T ${om.pdfString(f.name)}`,
    `/Opt [${opt}]`,
  ];
  if (f.tooltip !== undefined) parts.push(`/TU ${om.pdfString(f.tooltip)}`);

  let flags = commonFlags(f);
  if (f.combo) flags |= FF_COMBO | (f.editable ? FF_EDIT : 0);
  else if (f.multiSelect) flags |= FF_MULTI_SELECT;
  if (flags) parts.push(`/Ff ${flags}`);

  const indexOf = (v: string) => f.options.findIndex((o) => o.value === v);
  const chosen = choiceSelection(f);
  if (chosen.length > 0) {
    // A multi-select field's value is an ARRAY of strings; every other choice field holds one string.
    parts.push(
      f.multiSelect
        ? `/V [${chosen.map((v) => `${om.pdfString(v)}`).join(" ")}]`
        : `/V ${om.pdfString(chosen[0])}`,
    );
    const idx = chosen.map(indexOf).filter((i) => i >= 0);
    if (idx.length) parts.push(`/I [${idx.join(" ")}]`);
  }

  parts.push(`/Rect ${rectOf(node)} /F ${annotFlags(f)}${quadding(f.align)}`);
  parts.push(
    `/DA ${om.pdfString(`/${daFont} ${num2(node.style.fontSize)} Tf ${pdfColor(node.style.color)} rg`)}`,
  );
  if (apRef !== undefined) parts.push(`/AP << /N ${apRef} 0 R >>`);
  return `<< ${parts.join(" ")}${boxChrome(node)} >>`;
}

/** The `/A` action a push button fires. Scripted actions are deliberately not offered. */
function actionDict(a: ButtonAction, om: PDFObjectManager): string {
  switch (a.kind) {
    case "reset":
      return `/A << /S /ResetForm >>`;
    case "submit":
      // /Flags 4 = ExportFormat: post the field values as HTML form data rather than FDF, which is what
      // an ordinary web endpoint expects.
      return `/A << /S /SubmitForm /F << /FS /URL /F ${om.pdfUri(a.url)} >> /Flags 4 >>`;
    case "url":
      return `/A << /S /URI /URI ${om.pdfUri(a.url)} >>`;
  }
}

// One radio GROUP, collected across its individual buttons. `parentNum` is the shared /Btn field object
// (reserved up front, filled at finalize with the /Kids + the winning /V).
interface RadioGroup {
  parentNum: number;
  kids: number[];
  selected?: string;
  flags: number;
}

/**
 * Collects the document's form fields as pages render, then emits the catalog `/AcroForm` dictionary at
 * finalize. Mirrors `OutlineBuilder` / `DestRegistry`: a no-op returning "" when no field was placed, so
 * a document without a form stays byte-identical.
 */
export class AcroFormCollector {
  private fieldRefs: number[] = [];
  private radioGroups = new Map<string, RadioGroup>();
  // Only set when appearance baking is OFF - then the viewer has to draw every value. With baking on
  // (the default) it stays absent, which is also what PDF/A requires.
  private needAppearances = false;
  // The built-in Helvetica every field's /DA (and a button's baked caption) refers to. Created on first
  // use and shared, so the /DR entry and the appearance streams point at ONE font object - and a document
  // of checkboxes alone never emits it.
  private helvNum?: number;
  // Same for ZapfDingbats, emitted only when a check box or radio button exists.
  private zadbNum?: number;
  // Set once a signature field exists; the catalog then needs /SigFlags.
  private hasSignature = false;
  // Field name -> its kind, so a collision can say WHAT collided.
  private usedNames = new Map<string, string>();
  // Bake every field's appearance (default). Off = emit no /AP and set /NeedAppearances, i.e. let the
  // viewer draw everything - what react-pdf/pdfkit always does, and what we did before this step.
  private bake = true;
  // `renderToBytes(doc, { fieldFont: true })`: every field drawn in an embedded font names it in /DA.
  private fieldFont = false;
  // Embedded faces a field's /DA names, resource name -> Type0 object, for /DR.
  private daFonts = new Map<string, number>();

  /** Turn appearance baking off (`renderToBytes(doc, { fieldAppearances: false })`). */
  setBakeAppearances(on: boolean): void {
    this.bake = on;
  }

  /** Name the embedded font in every field's /DA, not only where Helvetica would lose characters. */
  setFieldFont(on: boolean): void {
    this.fieldFont = on;
  }

  /**
   * The font a field's /DA names - what a viewer redraws the field with, and types into it with. Helvetica,
   * unless the field draws in an embedded font and either the document asks for it (`fieldFont`) or that
   * font draws text of the field that Helvetica would leave out or replace (U+2011 as "-"): redrawn from
   * /DA, it would be lost. A font that lacks those characters too gains nothing and stays a subset. The
   * font goes in WHOLE, since a subset holds only the glyphs of today's value, not of what is typed later.
   */
  private daFont(node: FormFieldNode, texts: string[], om: PDFObjectManager): string {
    const inherited = node.font;
    if (inherited && om.isCustomFont(inherited.family, inherited.style)) {
      const { family, style } = inherited;
      const better = (t: string) => {
        const helv = coverFieldText(t, "Helvetica", NORMAL_STYLE, om, true);
        const lost = helv.dropped.length > 0 || helv.text !== t.replace(/\r\n?/g, "\n");
        return lost && coverFieldText(t, family, style, om, true).text !== helv.text;
      };
      if (this.fieldFont || texts.some(better)) {
        const { fontIndex, resourceIndex } = om.embedWhole(family, style)!;
        this.daFonts.set(`F${fontIndex}`, resourceIndex);
        return `F${fontIndex}`;
      }
    }
    this.helv(om);
    return "Helv";
  }

  /** The size to draw a value at. A field may ask for `0` - the PDF convention for "auto-size"; we then
   *  fit the capitals comfortably inside the box, which is what a viewer's auto-size does. */
  private drawSize(style: FieldStyle, height: number, capHeight: number): number {
    return fieldDrawSize(style.fontSize, height, style.borderWidth, capHeight);
  }

  /**
   * The font a field's baked appearance draws its text in: the font the field inherits when it is
   * EMBEDDED, else the standard Helvetica. PDF/A and PDF/UA require every font that draws to be
   * embedded, and a document that embeds its fonts means that. The /DA keeps naming Helvetica - it is
   * what a viewer redraws with once someone types, and a subset font could not draw the new characters.
   * What it lacks comes from the embedded fonts of the inherited fallback stack, and color emoji from
   * the document's emoji font, as in a `Text` beside it. Measuring and drawing both take the fonts
   * from here.
   */
  private faceFont(node: FormFieldNode, om: PDFObjectManager): AppearanceFont {
    const inherited = node.font;
    const embedded = (family: string, style: FontStyle) => {
      let resource: FontIndexes | undefined;
      // Emitted on first use: a fallback no field draws in stays out of the file.
      const once = () => (resource ??= om.getCustomFontResource(family, style)!);
      const face: FaceFont = {
        get res() {
          return `F${once().fontIndex}`;
        },
        // Drawn SHAPED (ligatures, joining forms) - the shaping `getStringWidth` measures with.
        encode: (text) => `<${om.encodeCustomText(family, text, style)}>`,
      };
      return { face, entry: () => `/F${once().fontIndex} ${once().resourceIndex} 0 R` };
    };
    const own =
      inherited && om.isCustomFont(inherited.family, inherited.style)
        ? {
            family: inherited.family,
            style: inherited.style,
            ...embedded(inherited.family, inherited.style),
          }
        : {
            family: "Helvetica",
            style: NORMAL_STYLE,
            face: HELV,
            entry: () => `/Helv ${this.helv(om)} 0 R`,
          };
    own.entry(); // the face's own font is in every face, drawn in or not
    const style = inherited?.style ?? NORMAL_STYLE;
    const fallback = (inherited?.fallback ?? [])
      .filter((family) => family !== own.family && om.isCustomFont(family, style))
      .map((family) => ({ family, style, ...embedded(family, style) }));
    const faces = [own, ...fallback];
    const fonts: FaceFonts = { style, faces };
    return {
      family: own.family,
      style: own.style,
      face: own.face,
      fonts,
      entry: (family) => faces.find((f) => f.family === family)!.entry(),
      spans: (text, multiline) => {
        // A glyph no font has would draw as .notdef (PDF/A forbids it) or, in Helvetica, as "?".
        const { spans, dropped } = coverFieldSpans(text, fonts, om, multiline);
        if (dropped.length > 0) om.reportMissingGlyph?.(dropped);
        return spans;
      },
    };
  }

  /**
   * A face as a Form XObject: `draw` paints it, with transparency states and shadings of its own for
   * any emoji; its `/Font` resources are the face's own font and each fallback a line drew in.
   */
  private appearance(
    node: FormFieldNode,
    om: PDFObjectManager,
    font: AppearanceFont,
    lines: FieldLine[],
    draw: (paint: PaintRegistry) => string,
  ): number {
    const paint = new PaintRegistry(om.objectSink());
    const content = draw(paint);
    const families = new Set([font.family]);
    for (const line of lines) for (const p of line.pieces) if (p.font) families.add(p.font.family);
    const fonts = [...families].map((family) => font.entry(family)).join(" ");
    return om.addFormXObject(
      `[0 0 ${num2(node.width)} ${num2(node.height)}]`,
      content,
      `/Font << ${fonts} >>${paint.resources()}`,
    );
  }

  /** Bake a text field's value into an appearance stream; returns the XObject number. */
  private bakeText(node: FormFieldNode, om: PDFObjectManager): number {
    const f = node.field;
    if (f.kind !== "text") throw new Error("bakeText: not a text field");
    const font = this.faceFont(node, om);
    const { capHeight } = om.getFontDecoration(font.family, font.style);
    const size = this.drawSize(node.style, node.height, capHeight);
    // A password field shows the mask, never the characters - the value still lives in /V.
    const spans = font.spans(
      f.password ? "•".repeat([...(f.value ?? "")].length) : (f.value ?? ""),
      f.multiline,
    );
    const innerWidth = Math.max(1, node.width - 2 * (2 + node.style.borderWidth));
    const multiline = f.multiline ?? false;
    const lines = fieldLines(spans, font.fonts, size, innerWidth, om, multiline);
    return this.appearance(node, om, font, lines, (paint) =>
      textFieldFace(
        node.width,
        node.height,
        node.style,
        lines,
        capHeight,
        size,
        font.face,
        multiline,
        paint,
        f.align,
      ),
    );
  }

  /** Bake a choice field: a combo shows its current value on one line, a list box shows its options
   *  with the selected rows highlighted. */
  private bakeChoice(node: FormFieldNode, om: PDFObjectManager): number {
    const f = node.field;
    if (f.kind !== "choice") throw new Error("bakeChoice: not a choice");
    const font = this.faceFont(node, om);
    const { capHeight } = om.getFontDecoration(font.family, font.style);
    const size = this.drawSize(node.style, node.height, capHeight);
    const shown = (v: string) => f.options.find((o) => o.value === v)?.label ?? v;
    const line = (text: string) => fieldLine(font.spans(text), font.fonts, size, om);
    const chosen = choiceSelection(f);
    const selected = new Set(chosen);

    if (f.combo) {
      const current = chosen.length ? [line(shown(chosen[0]))] : [];
      return this.appearance(node, om, font, current, (paint) =>
        textFieldFace(
          node.width,
          node.height,
          node.style,
          current,
          capHeight,
          size,
          font.face,
          false,
          paint,
          f.align,
        ),
      );
    }
    const rows = f.options.map((o) => ({
      ...line(o.label ?? o.value),
      selected: selected.has(o.value),
    }));
    return this.appearance(node, om, font, rows, (paint) =>
      listBoxFace(
        node.width,
        node.height,
        node.style,
        rows,
        capHeight,
        size,
        font.face,
        paint,
        f.align,
      ),
    );
  }

  get isEmpty(): boolean {
    return this.fieldRefs.length === 0;
  }

  private helv(om: PDFObjectManager): number {
    return (this.helvNum ??= om.addObject(
      `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`,
    ));
  }

  /**
   * ZapfDingbats, the font a check mark lives in. Needed even though we bake the appearance ourselves:
   * a viewer told to regenerate (`/NeedAppearances`, which filling a form sets) redraws a check box from
   * its `/DA`, and the conventional `/DA` for one names `/ZaDb`. Without the matching `/DR` entry the
   * viewer cannot resolve the font - poppler says "Unknown font tag 'ZaDb'" and draws no check at all.
   * No encoding: ZapfDingbats brings its own.
   */
  private zadb(om: PDFObjectManager): number {
    return (this.zadbNum ??= om.addObject(
      `<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>`,
    ));
  }

  /**
   * A field name is its identity: two fields sharing one are ONE field to every viewer, showing the same
   * value in both places and overwriting each other as the reader types. The format allows it and says
   * nothing, so the mistake surfaces only when someone fills the form. Named here instead.
   *
   * A radio GROUP is the exception - its buttons deliberately share a name, which is what makes them
   * mutually exclusive - so it never comes through here.
   */
  private claimName(name: string, kind: string): void {
    const taken = this.usedNames.get(name);
    if (taken !== undefined) {
      throw new Error(
        `@jasy/pdf: two form fields are called "${name}" (a ${taken} and a ${kind}). A name is a field's ` +
          "identity - a viewer would treat them as one field and show the same value in both places. " +
          "Give them different names, or use a RadioGroup if they are meant to belong together.",
      );
    }
    this.usedNames.set(name, kind);
  }

  /** Emit the widget object for one form-field IR node, register it as a field, and return its object
   *  number so the PageRenderer can add it to that page's /Annots. */
  addField(node: FormFieldNode, om: PDFObjectManager, structParent?: number): number {
    if (node.field.kind === "radio") return this.addRadio(node, om, structParent);
    this.claimName(node.field.name, node.field.kind);
    let dict: string;
    if (node.field.kind === "checkbox") {
      this.zadb(om); // its /DA names /ZaDb, so /DR has to carry it
      dict = buildCheckboxWidget(node, om);
    } else if (node.field.kind === "pushbutton") {
      dict = this.buildPushButtonWidget(node, om);
    } else if (node.field.kind === "signature") {
      dict = this.buildSignatureWidget(node, om);
    } else if (node.field.kind === "choice") {
      const f = node.field;
      // What a viewer shows: the labels, and the value an editable combo box may hold beyond them.
      const shown = [...f.options.map((o) => o.label ?? o.value), ...choiceSelection(f)];
      const da = this.daFont(node, shown, om);
      dict = buildChoiceWidget(node, da, om, this.bake ? this.bakeChoice(node, om) : undefined);
      // Only text and choice depend on the flag; the other kinds always carry a complete appearance,
      // so a document of checkboxes alone must not ask the viewer to redraw anything.
      if (!this.bake) this.needAppearances = true;
    } else {
      const da = this.daFont(node, [node.field.value ?? ""], om);
      dict = buildTextWidget(node, da, om, this.bake ? this.bakeText(node, om) : undefined);
      if (!this.bake) this.needAppearances = true;
    }
    const objNum = om.addObject(withStructParent(dict, structParent));
    this.fieldRefs.push(objNum);
    return objNum;
  }

  /** A push button (/Btn, Pushbutton flag): no value, an optional action, and a baked caption. The
   *  caption is measured here (the appearance module stays free of font metrics) and drawn into an
   *  appearance stream that carries its own font resource. */
  private buildPushButtonWidget(node: FormFieldNode, om: PDFObjectManager): string {
    const f = node.field;
    if (f.kind !== "pushbutton") throw new Error("buildPushButtonWidget: not a push button");
    const font = this.faceFont(node, om);
    const { capHeight } = om.getFontDecoration(font.family, font.style);
    // `fontSize: 0` means auto-size, here as everywhere: resolve it before measuring or drawing.
    const size = this.drawSize(node.style, node.height, capHeight);
    const spans = font.spans(f.label);
    const caption = spans.length ? fieldLine(spans, font.fonts, size, om) : undefined;
    const da = this.daFont(node, [f.label], om);
    const apRef = this.appearance(node, om, font, caption ? [caption] : [], (paint) =>
      pushButtonFace(
        node.width,
        node.height,
        node.style,
        caption,
        capHeight,
        font.face,
        size,
        paint,
      ),
    );

    const parts = [`/Type /Annot /Subtype /Widget /FT /Btn`, `/T ${om.pdfString(f.name)}`];
    if (f.tooltip !== undefined) parts.push(`/TU ${om.pdfString(f.tooltip)}`);
    parts.push(`/Ff ${FF_PUSHBUTTON | commonFlags(f)}`);
    parts.push(`/Rect ${rectOf(node)} /F ${annotFlags(f)}`);
    // /DA as well as the baked /AP: a viewer that REGENERATES the face (poppler does this for push
    // buttons; others do it while the button is pressed) needs the font + size + colour, or it draws the
    // box with no caption. With /DA it reproduces what we baked.
    parts.push(`/DA ${om.pdfString(`/${da} ${num2(size)} Tf ${pdfColor(node.style.color)} rg`)}`);
    parts.push(`/AP << /N ${apRef} 0 R >>`);
    if (f.action) parts.push(actionDict(f.action, om));
    // /MK /CA is the caption the viewer falls back to when IT regenerates the face (e.g. while pressed).
    return `<< ${parts.join(" ")}${boxChrome(node, `/CA ${om.pdfString(f.label)}`)} >>`;
  }

  /** A radio button: one KID widget of its group's shared field. The group field is reserved on first
   *  sight (and added to /Fields); each button adds itself to that field's /Kids. Returns the kid widget
   *  number, which goes into the PAGE /Annots (the parent field does not). */
  private addRadio(node: FormFieldNode, om: PDFObjectManager, structParent?: number): number {
    const f = node.field;
    if (f.kind !== "radio") throw new Error("addRadio: not a radio");
    let g = this.radioGroups.get(f.group);
    if (!g) {
      // Claimed ONCE, when the group comes into being: its buttons share the name deliberately, but the
      // group as a whole still has to collide with a text field of the same name like any other field.
      // A SECOND RadioGroup of the same name therefore joins this one rather than colliding - that is
      // how the buttons of one question are placed in two different spots and stay exclusive.
      this.claimName(f.group, "radio group");
      g = { parentNum: om.addObject(""), kids: [], flags: 0 };
      this.radioGroups.set(f.group, g);
      this.fieldRefs.push(g.parentNum);
    }
    // The flags live on the shared field, so every button contributes: marking any one of them
    // required (or read-only) applies to the group.
    g.flags |= commonFlags(f);
    if (f.selected) g.selected = f.value;

    const bbox = `[0 0 ${num2(node.width)} ${num2(node.height)}]`;
    const onRef = om.addFormXObject(bbox, radioOn(node.width, node.height, node.style));
    const offRef = om.addFormXObject(bbox, radioOff(node.width, node.height, node.style));
    const as = f.selected ? f.value : "Off";
    this.zadb(om); // same as a check box: a regenerating viewer draws the dot from /DA + /DR
    const parts = [
      `/Type /Annot /Subtype /Widget /Parent ${g.parentNum} 0 R`,
      `/Rect ${rectOf(node)} /F ${annotFlags(f)}`,
      `/AP << /N << /${escName(f.value)} ${onRef} 0 R /Off ${offRef} 0 R >> >>`,
      `/AS /${escName(as)}`,
      `/DA ${om.pdfString(`/ZaDb 0 Tf ${pdfColor(node.style.color)} rg`)}`,
    ];
    const kidNum = om.addObject(
      withStructParent(`<< ${parts.join(" ")}${boxChrome(node)} >>`, structParent),
    );
    g.kids.push(kidNum);
    return kidNum;
  }

  /** A signature field (/Sig): an EMPTY placeholder with a baked "sign here" face. No /V - an unsigned
   *  field has no value; a signing tool fills that in (and replaces this appearance) later. */
  private buildSignatureWidget(node: FormFieldNode, om: PDFObjectManager): string {
    const f = node.field;
    if (f.kind !== "signature") throw new Error("buildSignatureWidget: not a signature");
    this.hasSignature = true;
    const font = this.faceFont(node, om);
    const spans = font.spans(f.label ?? "");
    const { capHeight } = om.getFontDecoration(font.family, font.style);
    const size = this.drawSize(node.style, node.height, capHeight);
    const label = spans.length ? fieldLine(spans, font.fonts, size, om) : undefined;
    const apRef = this.appearance(node, om, font, label ? [label] : [], (paint) =>
      signatureFace(node.width, node.height, node.style, label, font.face, size, paint),
    );

    const parts = [`/Type /Annot /Subtype /Widget /FT /Sig`, `/T ${om.pdfString(f.name)}`];
    if (f.tooltip !== undefined) parts.push(`/TU ${om.pdfString(f.tooltip)}`);
    if (commonFlags(f)) parts.push(`/Ff ${commonFlags(f)}`);
    parts.push(`/Rect ${rectOf(node)} /F ${annotFlags(f)}`);
    parts.push(`/AP << /N ${apRef} 0 R >>`);
    return `<< ${parts.join(" ")}${boxChrome(node)} >>`;
  }

  finalize(om: PDFObjectManager): string {
    // Fill each reserved radio-group field now that all its buttons (Kids) are known.
    for (const [name, g] of this.radioGroups) {
      const kids = g.kids.map((k) => `${k} 0 R`).join(" ");
      const ff = FF_RADIO | FF_NO_TOGGLE_OFF | g.flags;
      om.replaceObject(
        g.parentNum,
        `<< /FT /Btn /Ff ${ff} /T ${om.pdfString(name)} /V /${escName(g.selected ?? "Off")} /Kids [${kids}] >>`,
      );
    }
    if (this.fieldRefs.length === 0) return "";
    const fields = this.fieldRefs.map((r) => `${r} 0 R`).join(" ");
    // /DR only lists the fonts a field's /DA actually references: /Helv (or an embedded face) for text,
    // choice and button captions, /ZaDb for the check mark of a box or radio button.
    const fonts = [
      this.helvNum ? `/Helv ${this.helvNum} 0 R` : "",
      this.zadbNum ? `/ZaDb ${this.zadbNum} 0 R` : "",
      ...[...this.daFonts].map(([res, num]) => `/${res} ${num} 0 R`),
    ].filter(Boolean);
    const dr = fonts.length ? ` /DR << /Font << ${fonts.join(" ")} >> >>` : "";
    const na = this.needAppearances ? " /NeedAppearances true" : "";
    // /SigFlags 3 = SignaturesExist | AppendOnly: the document holds a signature field, and it must be
    // updated incrementally so an existing signature stays verifiable.
    const sig = this.hasSignature ? " /SigFlags 3" : "";
    return `/AcroForm << /Fields [${fields}]${dr}${na}${sig} >>`;
  }
}

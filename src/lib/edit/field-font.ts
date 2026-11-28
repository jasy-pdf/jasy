import { zlibSync } from "fflate";
import { FontStyle } from "../common/font-style.ts";
import { HELV, type FaceFont } from "../forms/appearance.ts";
import { cidFont, fontDescriptor, toUnicodeCMap, type0Font } from "../utils/font-objects.ts";
import type { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { TTFParser } from "../utils/ttf-parser.ts";
import { isWoff, woffToSfnt } from "../utils/woff.ts";
import { isWoff2, woff2ToSfnt } from "../utils/woff2.ts";
import type { PdfDocument } from "./document.ts";
import { get, isDict, isRef, isStream, nameOf, type PdfObject } from "./objects.ts";
import type { IncrementalWriter } from "./writer.ts";

/** The font a filled field's value is measured and drawn in. */
export interface FieldFont {
  /** How an error names it, and what it suggests when the font cannot draw a value. */
  name: string;
  hint?: string;
  family: string;
  style: FontStyle;
  face: FaceFont;
  /** The `/Font` resource entry of the appearance that draws in it. */
  resource(): Promise<string>;
  /** The field's new `/DA`, as written, when the font replaces the one it named; absent: unchanged. */
  da?(original: string | undefined): Promise<string>;
}

/** The standard Helvetica: what a field is drawn in when `fillForm` is given no font. */
export const helvFieldFont = (writer: IncrementalWriter): FieldFont => ({
  name: "its font, Helvetica,",
  hint: "pass `font` to fillForm for a font that can",
  family: "Helvetica",
  style: FontStyle.Normal,
  face: HELV,
  resource: async () => `/Helv ${writer.helv()} 0 R`,
});

/** The name the face is registered under for measuring, and its /BaseFont. */
const FAMILY = "JasyFieldFont";

/**
 * A font handed to `fillForm`, embedded WHOLE rather than as a subset: it also goes into the form's `/DR`
 * and the field's `/DA`, so the viewer draws with it whatever is typed into the field later - and a
 * subset holds only the glyphs of today's value. Its objects are written once, on first use.
 */
export class EmbeddedFieldFont implements FieldFont {
  readonly name = "the font given to fillForm";
  readonly family = FAMILY;
  readonly style = FontStyle.Normal;
  readonly face: FaceFont;
  private type0?: Promise<number>;

  /** The font file as handed in: TrueType, WOFF or WOFF2. */
  static async load(
    bytes: Uint8Array,
    doc: PdfDocument,
    writer: IncrementalWriter,
    metrics: PDFObjectManager,
    res: string,
    str: (s: string) => Promise<string>,
  ): Promise<EmbeddedFieldFont> {
    const sfnt = isWoff2(bytes)
      ? await woff2ToSfnt(bytes)
      : isWoff(bytes)
        ? woffToSfnt(bytes)
        : bytes;
    return new EmbeddedFieldFont(doc, writer, new TTFParser(sfnt), metrics, res, str);
  }

  private constructor(
    private readonly doc: PdfDocument,
    private readonly writer: IncrementalWriter,
    private readonly ttf: TTFParser,
    metrics: PDFObjectManager,
    /** Its name in `/DR` and in the appearances, one the form does not use yet. */
    readonly res: string,
    /** A string as this file writes it, enciphered when the document is. */
    private readonly str: (s: string) => Promise<string>,
  ) {
    metrics.registerCustomFont(FAMILY, ttf.getData());
    this.face = { res, encode: (text) => `<${metrics.encodeCustomText(FAMILY, text)}>` };
  }

  /** Whether a field was drawn in it, so its objects exist and `/DR` has to name it. */
  get used(): boolean {
    return this.type0 !== undefined;
  }

  /** The Type0 font object. */
  ref(): Promise<number> {
    return (this.type0 ??= this.write());
  }

  async resource(): Promise<string> {
    return `/${this.res} ${await this.ref()} 0 R`;
  }

  da(original: string | undefined): Promise<string> {
    return this.str(daWithFont(original, this.res));
  }

  private async write(): Promise<number> {
    const stream = async (extra: string, data: Uint8Array) => {
      const z = zlibSync(data);
      return {
        dict: `${extra}/Filter /FlateDecode`,
        data: (await this.doc.encryptForWrite(z)) ?? z,
      };
    };
    const program = this.ttf.getData();
    // /Length1 is the UNCOMPRESSED font-program length.
    const fontFile = this.writer.add(await stream(`/Length1 ${program.length} `, program));
    const descriptor = this.writer.add(fontDescriptor(FAMILY, this.ttf, fontFile));
    const strings = new Map([
      ["Adobe", await this.str("Adobe")],
      ["Identity", await this.str("Identity")],
    ]);
    const cid = this.writer.add(
      cidFont(FAMILY, this.ttf, descriptor, "all", (s) => strings.get(s)!),
    );
    const toUnicode = this.writer.add(await stream("", toUnicodeCMap(this.ttf, "all")));
    return this.writer.add(type0Font(FAMILY, cid, toUnicode));
  }
}

/**
 * The font a field's `/DA` names, when the file embeds it WHOLE as a TrueType - what a form made with
 * jasy carries where a field needs more than Helvetica (`fieldFont`), so filling it needs no `font`. A
 * subset holds only the glyphs of the value it was made for, so it is left alone, as is anything else.
 */
export class OwnFieldFonts {
  // By resource name: one face is read once, however many fields name it.
  private readonly known = new Map<string, FieldFont | undefined>();

  constructor(
    private readonly doc: PdfDocument,
    private readonly metrics: PDFObjectManager,
    private readonly drFonts: PdfObject | undefined,
  ) {}

  for(da: string | undefined): FieldFont | undefined {
    const res = da ? /\/([^\s/()<>[\]{}%]+)\s+-?[\d.]+\s+Tf/.exec(da)?.[1] : undefined;
    if (res === undefined) return undefined;
    if (!this.known.has(res)) this.known.set(res, this.read(res));
    return this.known.get(res);
  }

  private read(res: string): FieldFont | undefined {
    const { doc, metrics } = this;
    const family = `JasyOwnFont-${res}`;
    const entry = get(doc.resolve(this.drFonts), res);
    if (!isRef(entry)) return undefined;
    const type0 = doc.resolve(entry);
    const base = nameOf(get(type0, "BaseFont"));
    if (
      nameOf(get(type0, "Subtype")) !== "Type0" ||
      nameOf(get(type0, "Encoding")) !== "Identity-H"
    )
      return undefined;
    if (base === undefined || /^[A-Z]{6}\+/.test(base)) return undefined; // a subset
    const descendants = doc.resolve(get(type0, "DescendantFonts"));
    const cid = doc.resolve(Array.isArray(descendants) ? descendants[0] : undefined);
    if (nameOf(get(cid, "CIDToGIDMap")) !== "Identity") return undefined;
    const program = doc.resolve(get(doc.resolve(get(cid, "FontDescriptor")), "FontFile2"));
    if (!isStream(program)) return undefined;
    try {
      metrics.registerCustomFont(family, doc.streamData(program));
    } catch {
      return undefined; // not a font we can read: Helvetica, as before
    }
    return {
      name: "its font",
      hint: "pass `font` to fillForm for a font that can",
      family,
      style: FontStyle.Normal,
      face: { res, encode: (text) => `<${metrics.encodeCustomText(family, text)}>` },
      resource: async () => `/${res} ${entry.num} ${entry.gen} R`,
    };
  }
}

/** A resource name the form's `/DR /Font` does not hold yet. */
export function freeFontName(doc: PdfDocument, fonts: PdfObject | undefined): string {
  const dict = doc.resolve(fonts);
  const taken = isDict(dict) ? dict.map : new Map<string, PdfObject>();
  let name = "JasyF";
  for (let i = 1; taken.has(name); i++) name = `JasyF${i}`;
  return name;
}

/** `/DA` naming `res` instead of the font it named, keeping the size and the color. */
export function daWithFont(da: string | undefined, res: string): string {
  const tf = /\/[^\s/()<>[\]{}%]+(\s+-?[\d.]+\s+Tf)/;
  if (da && tf.test(da)) return da.replace(tf, `/${res}$1`);
  return `/${res} 0 Tf ${da ?? "0 g"}`.trim();
}

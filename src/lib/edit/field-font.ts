import { zlibSync } from "fflate";
import { FontStyle } from "../common/font-style.ts";
import { HELV, type FaceFont } from "../forms/appearance.ts";
import { cidFont, fontDescriptor, toUnicodeCMap, type0Font } from "../utils/font-objects.ts";
import type { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { TTFParser } from "../utils/ttf-parser.ts";
import { isWoff, woffToSfnt } from "../utils/woff.ts";
import { isWoff2, woff2ToSfnt } from "../utils/woff2.ts";
import type { PdfDocument } from "./document.ts";
import { isDict, type PdfObject } from "./objects.ts";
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
  hint: "pass `font` to fillForm to draw them in one that can",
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

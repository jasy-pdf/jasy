import { zlibSync } from "fflate";
import { FontStyle } from "../common/font-style.ts";
import { HELV, type FaceFont } from "../forms/appearance.ts";
import {
  bfcharBlocks,
  cidFont,
  fontDescriptor,
  toUnicodeCMap,
  type0Font,
} from "../utils/font-objects.ts";
import type { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { TTFParser } from "../utils/ttf-parser.ts";
import { isWoff, woffToSfnt } from "../utils/woff.ts";
import { isWoff2, woff2ToSfnt } from "../utils/woff2.ts";
import type { PdfDocument } from "./document.ts";
import { get, isDict, isRef, isStream, nameOf, type PdfObject } from "./objects.ts";
import { bytesFromLatin1, latin1FromBytes } from "../utils/bytes.ts";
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

/** A stream we write, compressed and - in an encrypted document - enciphered. */
async function newStream(doc: PdfDocument, extra: string, data: Uint8Array) {
  const z = zlibSync(data);
  return { dict: `${extra}/Filter /FlateDecode`, data: (await doc.encryptForWrite(z)) ?? z };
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
  private toUnicode?: number;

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
    private readonly metrics: PDFObjectManager,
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

  /** Write its ToUnicode, once every field is drawn: a ligature glyph the fill drew is in it then. */
  async finish(): Promise<void> {
    if (this.toUnicode === undefined) return;
    const map = toUnicodeCMap(this.ttf, "all", this.metrics.shapedGlyphs(FAMILY));
    this.writer.update(this.toUnicode, await newStream(this.doc, "", map));
  }

  private async write(): Promise<number> {
    const program = this.ttf.getData();
    // /Length1 is the UNCOMPRESSED font-program length.
    const fontFile = this.writer.add(
      await newStream(this.doc, `/Length1 ${program.length} `, program),
    );
    const descriptor = this.writer.add(fontDescriptor(FAMILY, this.ttf, fontFile));
    const strings = new Map([
      ["Adobe", await this.str("Adobe")],
      ["Identity", await this.str("Identity")],
    ]);
    const cid = this.writer.add(
      cidFont(FAMILY, this.ttf, descriptor, "all", (s) => strings.get(s)!),
    );
    this.toUnicode = this.writer.add("<< >>"); // filled by finish()
    return this.writer.add(type0Font(FAMILY, cid, this.toUnicode));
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
  // The ToUnicode of each face read, by the family it is measured under.
  private readonly toUnicode = new Map<string, PdfObject | undefined>();

  constructor(
    private readonly doc: PdfDocument,
    private readonly writer: IncrementalWriter,
    private readonly metrics: PDFObjectManager,
    private readonly drFonts: PdfObject | undefined,
  ) {}

  /**
   * Extend a face's ToUnicode by the ligature glyphs the fill drew and it does not list yet - otherwise
   * the new value copies out wrong. The additions are APPENDED before `endcmap`, so everything the stream
   * held stays byte for byte, whatever the reader below makes of it. Grouped by the ToUnicode object,
   * which two fonts may share: each is read and written once, with every addition.
   */
  async finish(): Promise<void> {
    const byObject = new Map<number, Map<number, number[]>>();
    for (const [family, ref] of this.toUnicode) {
      if (!isRef(ref)) continue;
      const added = byObject.get(ref.num) ?? new Map<number, number[]>();
      for (const [glyph, codes] of this.metrics.shapedGlyphs(family)) added.set(glyph, codes);
      byObject.set(ref.num, added);
    }
    for (const [num, shaped] of byObject) {
      const stream = this.doc.getObject(num);
      if (shaped.size === 0 || !isStream(stream)) continue;
      const cmap = latin1FromBytes(this.doc.streamData(stream));
      const end = endcmapAt(cmap);
      const known = readToUnicode(cmap);
      const added = new Map([...shaped].filter(([glyph]) => !known.has(glyph)));
      if (added.size === 0 || end < 0) continue;
      const extended = `${cmap.slice(0, end)}${bfcharBlocks(added)}\n${cmap.slice(end)}`;
      this.writer.update(num, await newStream(this.doc, "", bytesFromLatin1(extended)));
    }
  }

  for(da: string | undefined): FieldFont | undefined {
    const res = da ? /\/([^\s/()<>[\]{}%]+)\s+-?[\d.]+\s+Tf/.exec(da)?.[1] : undefined;
    if (res === undefined) return undefined;
    if (!this.known.has(res)) this.known.set(res, this.read(res));
    return this.known.get(res);
  }

  private read(res: string): FieldFont | undefined {
    const { doc, metrics } = this;
    // `res` is the name as written (it goes back out that way); /DR holds it decoded - /F#31 is /F1.
    const key = res.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) =>
      String.fromCharCode(parseInt(h, 16)),
    );
    const entry = get(doc.resolve(this.drFonts), key);
    if (!isRef(entry)) return undefined;
    // By the font OBJECT: two names for one font measure and shape as one face.
    const family = `JasyOwnFont-${entry.num}`;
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
    this.toUnicode.set(family, get(type0, "ToUnicode"));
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

/** Where the `endcmap` OPERATOR stands - not the word in a comment or a string - or -1. */
export function endcmapAt(cmap: string): number {
  // Blanked to the same length, so a position in it is a position in the original.
  const code = cmap.replace(/%[^\r\n]*|\((?:\\.|[^\\)])*\)/g, (m) => " ".repeat(m.length));
  let at = -1;
  for (const m of code.matchAll(/(?<![A-Za-z])endcmap(?![A-Za-z])/g)) at = m.index!;
  return at;
}

/** Glyph -> code points, out of a ToUnicode CMap's `bfchar` and `bfrange` sections. */
export function readToUnicode(written: string): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const cmap = written.replace(/%[^\r\n]*/g, ""); // a comment, anywhere between operands
  // A hex string may hold whitespace anywhere, and an odd last digit stands for digit + 0.
  const digits = (h: string) => {
    const d = h.replace(/\s+/g, "");
    return d.length % 2 ? d + "0" : d;
  };
  const units = (written: string) => {
    const hex = digits(written);
    const u: number[] = [];
    // UTF-16BE; a lone last byte (a one-byte destination) is a code unit of its own.
    for (let i = 0; i < hex.length; i += 4) u.push(parseInt(hex.slice(i, i + 4), 16));
    return [...String.fromCharCode(...u)].map((c) => c.codePointAt(0)!);
  };
  for (const [, body] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, src, dst] of body!.matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]*)>/g))
      out.set(parseInt(digits(src!), 16), units(dst!));
  }
  for (const [, body] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, lo, hi, dst] of body!.matchAll(
      /<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(<[0-9A-Fa-f\s]*>|\[[^\]]*\])/g,
    )) {
      const from = parseInt(digits(lo!), 16);
      const to = parseInt(digits(hi!), 16);
      // Identity-H codes are two bytes: a range past them is not one this font can hold, and expanding
      // it would be a hostile file's way to stall the fill.
      if (!(from <= to && to <= 0xffff)) continue;
      if (dst!.startsWith("[")) {
        [...dst!.matchAll(/<([0-9A-Fa-f\s]*)>/g)]
          .slice(0, to - from + 1)
          .forEach(([, d], i) => out.set(from + i, units(d!)));
      } else {
        const base = units(dst!.slice(1, -1));
        for (let g = from; g <= to; g++)
          out.set(g, [...base.slice(0, -1), base[base.length - 1]! + (g - from)]);
      }
    }
  }
  return out;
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

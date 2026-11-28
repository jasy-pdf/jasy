import { md5 } from "./md5.ts";
import { bytesFromLatin1 } from "./bytes.ts";
import type { TTFParser } from "./ttf-parser.ts";
import { subsetTTF } from "./ttf-subsetter.ts";

/**
 * The PDF objects of an embedded TrueType face (Type0 / Identity-H over a CIDFontType2), as plain
 * strings and bytes. Both pipelines write them - a new document through `PDFObjectManager`, a filled form
 * through the incremental writer - so each brings its own object numbers, its own string encoding (an
 * encrypted file enciphers strings) and its own stream wrapping (compression, encryption).
 */

// Escapes a string into a valid PDF /Name token. A raw space or delimiter in a /Name (e.g. a font
// family like "Great Vibes" or "Times New Roman") breaks the dictionary, so such chars become #XX.
export const pdfName = (s: string): string =>
  s.replace(
    /[^\x21-\x7e]|[#()<>[\]{}/%]/g,
    (c) => "#" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"),
  );

/** A deterministic 6-uppercase-letter subset tag (PDF/A wants the "TAG+FontName" form). */
export function subsetTag(pdfName: string, used: Set<number>): string {
  const h = md5(new TextEncoder().encode(pdfName + [...used].sort((a, b) => a - b).join(",")));
  let tag = "";
  for (let i = 0; i < 6; i++) tag += String.fromCharCode(65 + (h[i] % 26));
  return tag;
}

/** The font program holding only the used glyphs' outlines. */
export function subsetProgram(ttf: TTFParser, used: Set<number>): Uint8Array {
  return subsetTTF(ttf.getData(), used);
}

export function fontDescriptor(name: string, ttf: TTFParser, fontFile: number): string {
  const [x0, y0, x1, y1] = ttf.bbox;
  return (
    `<< /Type /FontDescriptor /FontName /${pdfName(name)} /Flags 4 ` +
    `/FontBBox [${x0} ${y0} ${x1} ${y1}] /ItalicAngle 0 ` +
    `/Ascent ${ttf.ascent} /Descent ${ttf.descent} /CapHeight ${ttf.ascent} /StemV 80 ` +
    `/FontFile2 ${fontFile} 0 R >>`
  );
}

/** The glyphs a face is embedded with: the ones a document used (a subset), or every one. */
export type EmbeddedGlyphs = Set<number> | "all";

/**
 * CIDToGIDMap /Identity means CID == GID. A subset's /W lists only the USED glyphs' widths (sparse, one
 * `gid [w]` entry each), everything else falls back to /DW; a whole font lists every width in one run.
 * `str` writes a string the way the caller's file needs.
 */
export function cidFont(
  name: string,
  ttf: TTFParser,
  descriptor: number,
  glyphs: EmbeddedGlyphs,
  str: (s: string) => string,
): string {
  const all = ttf.glyphWidths();
  // Four decimals: a 2048-unit font's widths are not whole thousandths, and rounding them drew every
  // line a fraction wider or narrower than it was measured. A 1000-unit font stays byte-identical.
  const width = (g: number) => Number((all[g] ?? 1000).toFixed(4));
  const w =
    glyphs === "all"
      ? `0 [${all.map((_, g) => width(g)).join(" ")}]`
      : [...glyphs]
          .sort((a, b) => a - b)
          .map((g) => `${g} [${width(g)}]`)
          .join(" ");
  return (
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${pdfName(name)} ` +
    `/CIDSystemInfo << /Registry ${str("Adobe")} /Ordering ${str("Identity")} /Supplement 0 >> ` +
    `/FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity ` +
    `/DW 1000 /W [${w}] >>`
  );
}

/**
 * Maps glyph id -> Unicode so the text stays copy-/searchable (rendering doesn't need it). Lists the
 * embedded glyphs, every one the cmap names for a whole font. A SHAPED glyph wins: it is often absent from the cmap (a ligature) or maps back to a
 * presentation form rather than the letter that was written (a joining form), so the reverse cmap alone
 * would make copied text wrong.
 */
export function toUnicodeCMap(
  ttf: TTFParser,
  glyphs: EmbeddedGlyphs,
  shapedOrigins: ReadonlyMap<number, number[]> = new Map(),
): Uint8Array {
  const rev = ttf.reverseCmap();
  // A whole font: every glyph the cmap names, and the shaped ones it does not (a ligature).
  const ids = glyphs === "all" ? new Set([...rev.keys(), ...shapedOrigins.keys()]) : glyphs;
  const entries = new Map<number, number[]>();
  for (const g of ids) {
    const codes = shapedOrigins.get(g) ?? (rev.has(g) ? [rev.get(g)!] : undefined);
    if (codes) entries.set(g, codes);
  }
  return toUnicodeStream(entries);
}

/** A ToUnicode CMap for these glyph -> code points entries, in glyph order. */
export function toUnicodeStream(byGlyph: ReadonlyMap<number, number[]>): Uint8Array {
  const body =
    `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n` +
    `/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n` +
    `/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n` +
    `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${bfcharBlocks(byGlyph)}\n` +
    `endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  return bytesFromLatin1(body);
}

/** The `bfchar` sections for these entries, in glyph order, at most 100 per section. */
export function bfcharBlocks(byGlyph: ReadonlyMap<number, number[]>): string {
  const hex4 = (n: number) => n.toString(16).padStart(4, "0").toUpperCase();
  // A code point above the BMP needs its surrogate PAIR here - a `bfchar` destination is UTF-16BE.
  const utf16 = (code: number) =>
    code > 0xffff
      ? hex4(0xd800 + ((code - 0x10000) >> 10)) + hex4(0xdc00 + ((code - 0x10000) & 0x3ff))
      : hex4(code);
  const entries = [...byGlyph].sort(([a], [b]) => a - b);
  const blocks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const block = entries.slice(i, i + 100);
    const lines = block.map(([gid, codes]) => `<${hex4(gid)}> <${codes.map(utf16).join("")}>`);
    blocks.push(`${block.length} beginbfchar\n${lines.join("\n")}\nendbfchar`);
  }
  return blocks.join("\n");
}

export function type0Font(name: string, cidFont: number, toUnicode: number): string {
  return (
    `<< /Type /Font /Subtype /Type0 /BaseFont /${pdfName(name)} /Encoding /Identity-H ` +
    `/DescendantFonts [${cidFont} 0 R] /ToUnicode ${toUnicode} 0 R >>`
  );
}

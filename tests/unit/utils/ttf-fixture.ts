import { buildGsub, coverage1, ligature } from "../support/gsub-builder.ts";
// A minimal but valid TTF with the 5 metric tables and 4 glyphs (.notdef, 'A', 'B', ' ')
// and known advance widths, so tests can assert exact metrics without an MB-sized font.
// Pass `advances` to mint a distinct variant (e.g. a wider "bold") - default is A=500, B=700.
// The 5 metric tables of the minimal font: .notdef(0), 'A'(1), 'B'(2), ' '(3) at em 1000.
function baseTables(advances: number[]): [string, Buffer][] {
  const head = Buffer.alloc(54);
  head.writeUInt16BE(1000, 18); // unitsPerEm

  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(advances.length, 4); // numGlyphs

  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(advances.length, 34); // numberOfHMetrics

  const hmtx = Buffer.alloc(advances.length * 4);
  advances.forEach((a, i) => hmtx.writeUInt16BE(a, i * 4)); // {advanceWidth, lsb=0}

  // cmap format 4: segments {space}, {A..B}, {0xFFFF terminator}; idDelta maps each char.
  const sub = Buffer.alloc(40);
  sub.writeUInt16BE(4, 0); // format
  sub.writeUInt16BE(40, 2); // length
  sub.writeUInt16BE(6, 6); // segCountX2 (3 segments)
  const endCodes = 14;
  const startCodes = endCodes + 6 + 2; // +2 reservedPad
  const idDeltas = startCodes + 6;
  [0x20, 0x42, 0xffff].forEach((v, i) => sub.writeUInt16BE(v, endCodes + i * 2));
  [0x20, 0x41, 0xffff].forEach((v, i) => sub.writeUInt16BE(v, startCodes + i * 2));
  [65507, 65472, 1].forEach((v, i) => sub.writeUInt16BE(v, idDeltas + i * 2));

  const cmapHeader = Buffer.alloc(12);
  cmapHeader.writeUInt16BE(1, 2); // numTables
  cmapHeader.writeUInt16BE(3, 4); // platformID
  cmapHeader.writeUInt16BE(1, 6); // encodingID
  cmapHeader.writeUInt32BE(12, 8); // subtable offset
  const cmap = Buffer.concat([cmapHeader, sub]);

  return [
    ["head", head],
    ["maxp", maxp],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["cmap", cmap],
  ];
}

export function buildTestTtf(advances: number[] = [0, 500, 700, 250]): Buffer {
  return assembleTtf(baseTables(advances));
}

// The minimal font plus a legacy `kern` table (format 0) kerning the pair A-B by `value` font units.
// Layout: kern header(4) + subtable header(14: version, length, coverage, nPairs, search fields) +
// one pair(6). Our reader takes length @p+2, coverage @p+4, nPairs @p+6, pairs @p+14 (p = byte 4).
export function buildKernTtf(value = -100): Buffer {
  const kern = Buffer.alloc(24);
  kern.writeUInt16BE(0, 0); // kern version (OpenType/Microsoft)
  kern.writeUInt16BE(1, 2); // nTables
  kern.writeUInt16BE(0, 4); // subtable version               (p+0)
  kern.writeUInt16BE(20, 6); // subtable length (14 + 6)       (p+2)
  kern.writeUInt16BE(0x0001, 8); // coverage: horizontal, fmt 0 (p+4)
  kern.writeUInt16BE(1, 10); // nPairs                          (p+6)
  kern.writeUInt16BE(1, 18); // pair left glyph  A=1            (p+14)
  kern.writeUInt16BE(2, 20); // pair right glyph B=2
  kern.writeInt16BE(value, 22); // pair value
  return assembleTtf([...baseTables([0, 500, 700, 250]), ["kern", kern]]);
}

// The minimal font plus a GPOS with a `kern` feature: one PairPos (format 1) lookup kerning A-B by
// `xAdvance` font units. Exercises the feature scan, the lookup/subtable walk, coverage and the
// value-record parsing - the whole GPOS Type 2 path, on a font that has NO `kern` table.
export function buildGposKernTtf(xAdvance = -150): Buffer {
  const g = Buffer.alloc(62);
  // header
  g.writeUInt16BE(1, 0); // majorVersion
  g.writeUInt16BE(0, 2); // minorVersion
  g.writeUInt16BE(10, 4); // scriptListOffset
  g.writeUInt16BE(12, 6); // featureListOffset
  g.writeUInt16BE(26, 8); // lookupListOffset
  // scriptList @10: count 0
  g.writeUInt16BE(0, 10);
  // featureList @12: count 1, record "kern" -> feature @ +8
  g.writeUInt16BE(1, 12);
  g.write("kern", 14, "latin1");
  g.writeUInt16BE(8, 18); // featureOffset (rel to featureList=12) -> 20
  // feature table @20: featureParams 0, lookupIndexCount 1, lookupListIndex 0
  g.writeUInt16BE(0, 20);
  g.writeUInt16BE(1, 22);
  g.writeUInt16BE(0, 24);
  // lookupList @26: count 1, offset 4 -> lookup @30
  g.writeUInt16BE(1, 26);
  g.writeUInt16BE(4, 28);
  // lookup @30: type 2, flag 0, subTableCount 1, subtableOffset 8 -> subtable @38
  g.writeUInt16BE(2, 30);
  g.writeUInt16BE(0, 32);
  g.writeUInt16BE(1, 34);
  g.writeUInt16BE(8, 36);
  // PairPos format 1 @38: posFormat 1, coverageOffset 12, valueFormat1 0x0004, valueFormat2 0,
  //                       pairSetCount 1, pairSetOffset 18
  g.writeUInt16BE(1, 38);
  g.writeUInt16BE(12, 40); // coverage @50
  g.writeUInt16BE(0x0004, 42); // valueFormat1 = XAdvance
  g.writeUInt16BE(0, 44); // valueFormat2
  g.writeUInt16BE(1, 46); // pairSetCount
  g.writeUInt16BE(18, 48); // pairSetOffset @56
  // coverage (format 1) @50: format 1, glyphCount 1, glyph A=1
  g.writeUInt16BE(1, 50);
  g.writeUInt16BE(1, 52);
  g.writeUInt16BE(1, 54);
  // pairSet @56: pairValueCount 1, {secondGlyph B=2, value1.xAdvance}
  g.writeUInt16BE(1, 56);
  g.writeUInt16BE(2, 58);
  g.writeInt16BE(xAdvance, 60);
  return assembleTtf([...baseTables([0, 500, 700, 250]), ["GPOS", g]]);
}

// The same kerning, with the PairPos behind an Extension subtable (lookup type 9) - how large fonts
// reach subtables past 64 KB. The PairPos keeps its bytes; only the lookup points through 8 more.
export function buildGposExtensionKernTtf(xAdvance = -150): Buffer {
  const plain = buildGposKernTtf(xAdvance);
  const gpos = gposOf(plain);
  const g = Buffer.alloc(gpos.length + 8);
  gpos.copy(g, 0, 0, 38); // header, feature list, lookup list, lookup
  g.writeUInt16BE(9, 30); // lookupType 9 = extension; its subtable is still @38
  g.writeUInt16BE(1, 38); // posFormat 1
  g.writeUInt16BE(2, 40); // extensionLookupType 2 = pair adjustment
  g.writeUInt32BE(8, 42); // extensionOffset -> PairPos @46
  gpos.copy(g, 46, 38);
  return assembleTtf([...baseTables([0, 500, 700, 250]), ["GPOS", g]]);
}

/** The GPOS table's bytes out of an assembled font. */
function gposOf(font: Buffer): Buffer {
  const numTables = font.readUInt16BE(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (font.toString("latin1", rec, rec + 4) === "GPOS") {
      return font.subarray(
        font.readUInt32BE(rec + 8),
        font.readUInt32BE(rec + 8) + font.readUInt32BE(rec + 12),
      );
    }
  }
  throw new Error("no GPOS");
}

// A minimal TTF whose cmap is FORMAT 12, mapping a single astral code point (default U+1F600 😀)
// to a glyph with a known advance (default 900 units @ em 1000). Lets tests assert that astral
// text is measured by code point, not by UTF-16 unit (an emoji is one glyph, not two half-widths).
export function buildAstralTtf(codePoint = 0x1f600, advance = 900): Buffer {
  const head = Buffer.alloc(54);
  head.writeUInt16BE(1000, 18); // unitsPerEm

  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(2, 4); // numGlyphs: .notdef + the emoji

  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(2, 34); // numberOfHMetrics

  const hmtx = Buffer.alloc(8);
  hmtx.writeUInt16BE(0, 0); // .notdef advance
  hmtx.writeUInt16BE(advance, 4); // emoji glyph advance

  // cmap format 12: one sequential group {codePoint -> glyph 1}.
  const sub = Buffer.alloc(28);
  sub.writeUInt16BE(12, 0); // format
  sub.writeUInt32BE(28, 4); // length
  sub.writeUInt32BE(1, 12); // nGroups
  sub.writeUInt32BE(codePoint, 16); // startCharCode
  sub.writeUInt32BE(codePoint, 20); // endCharCode
  sub.writeUInt32BE(1, 24); // startGlyphID

  const cmapHeader = Buffer.alloc(12);
  cmapHeader.writeUInt16BE(1, 2); // numTables
  cmapHeader.writeUInt16BE(3, 4); // platformID
  cmapHeader.writeUInt16BE(10, 6); // encodingID 10 = full Unicode (astral)
  cmapHeader.writeUInt32BE(12, 8); // subtable offset
  const cmap = Buffer.concat([cmapHeader, sub]);

  return assembleTtf([
    ["head", head],
    ["maxp", maxp],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["cmap", cmap],
  ]);
}

// A single-contour SQUARE glyph (100,100)-(900,900), all corners on-curve. getGlyphPath should
// trace it as M + 3 L + Z.
function squareGlyf(): Buffer {
  const glyf = Buffer.alloc(34);
  glyf.writeInt16BE(1, 0); // numberOfContours
  glyf.writeInt16BE(100, 2); // xMin / yMin / xMax / yMax
  glyf.writeInt16BE(100, 4);
  glyf.writeInt16BE(900, 6);
  glyf.writeInt16BE(900, 8);
  glyf.writeUInt16BE(3, 10); // endPtsOfContours[0] = last point index
  glyf.writeUInt16BE(0, 12); // instructionLength
  [0x01, 0x01, 0x01, 0x01].forEach((f, i) => glyf.writeUInt8(f, 14 + i)); // all on-curve, long deltas
  [100, 0, 800, 0].forEach((d, i) => glyf.writeInt16BE(d, 18 + i * 2)); // x deltas
  [100, 800, 0, -800].forEach((d, i) => glyf.writeInt16BE(d, 26 + i * 2)); // y deltas
  return glyf;
}

// A single-contour glyph with ONE off-curve control point: on(0,0), off(500,1000), on(1000,0).
// getGlyphPath should trace it as M + one Q (through the control) + Z (the straight closing base).
function quadGlyf(): Buffer {
  const glyf = Buffer.alloc(30); // 29 bytes of data, padded to an even length for short loca
  glyf.writeInt16BE(1, 0); // numberOfContours
  glyf.writeInt16BE(0, 2); // bbox xMin / yMin / xMax / yMax
  glyf.writeInt16BE(0, 4);
  glyf.writeInt16BE(1000, 6);
  glyf.writeInt16BE(1000, 8);
  glyf.writeUInt16BE(2, 10); // endPtsOfContours[0]
  glyf.writeUInt16BE(0, 12); // instructionLength
  [0x01, 0x00, 0x01].forEach((f, i) => glyf.writeUInt8(f, 14 + i)); // on, OFF, on - all long deltas
  [0, 500, 500].forEach((d, i) => glyf.writeInt16BE(d, 17 + i * 2)); // x deltas
  [0, 1000, -1000].forEach((d, i) => glyf.writeInt16BE(d, 23 + i * 2)); // y deltas
  return glyf;
}

// Wraps a single outline glyph (glyph 1; glyph 0 is an empty .notdef) into a valid TTF, reachable
// via a format-12 cmap at `codePoint`. The glyf body is padded to an even length so the short loca
// offsets (stored halved) stay integral.
function wrapGlyphFont(glyf: Buffer, codePoint: number): Buffer {
  const head = Buffer.alloc(54);
  head.writeUInt16BE(1000, 18); // unitsPerEm
  // head[50] indexToLocFormat stays 0 => short loca

  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(2, 4); // numGlyphs: .notdef + the outline glyph

  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(2, 34); // numberOfHMetrics

  const hmtx = Buffer.alloc(8);
  hmtx.writeUInt16BE(0, 0);
  hmtx.writeUInt16BE(1000, 4);

  // loca (short): byte offsets / 2. glyph0 empty (0..0), glyph1 spans 0..glyf.length.
  const loca = Buffer.alloc(6);
  loca.writeUInt16BE(0, 0);
  loca.writeUInt16BE(0, 2);
  loca.writeUInt16BE(glyf.length / 2, 4);

  // cmap format 12: codePoint -> glyph 1.
  const sub = Buffer.alloc(28);
  sub.writeUInt16BE(12, 0);
  sub.writeUInt32BE(28, 4);
  sub.writeUInt32BE(1, 12);
  sub.writeUInt32BE(codePoint, 16);
  sub.writeUInt32BE(codePoint, 20);
  sub.writeUInt32BE(1, 24);
  const cmapHeader = Buffer.alloc(12);
  cmapHeader.writeUInt16BE(1, 2);
  cmapHeader.writeUInt16BE(3, 4);
  cmapHeader.writeUInt16BE(10, 6);
  cmapHeader.writeUInt32BE(12, 8);
  const cmap = Buffer.concat([cmapHeader, sub]);

  return assembleTtf([
    ["head", head],
    ["maxp", maxp],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["cmap", cmap],
    ["loca", loca],
    ["glyf", glyf],
  ]);
}

// A TTF whose glyph 1 is a square outline (see squareGlyf), reachable at `codePoint`.
export function buildOutlineTtf(codePoint = 0x1f600): Buffer {
  return wrapGlyphFont(squareGlyf(), codePoint);
}

// A TTF whose glyph 1 has a quadratic curve (see quadGlyf), reachable at `codePoint`.
export function buildQuadTtf(codePoint = 0x1f600): Buffer {
  return wrapGlyphFont(quadGlyf(), codePoint);
}

// A COLR v0 / CPAL color font. Base glyph 1 (reached at `codePoint`) has two layers: the square
// glyph 2 in palette color 0 (red), then the curve glyph 3 in palette color 1 (blue). Glyphs 0
// and 1 have no outline of their own - the color comes entirely from the layers.
export function buildColorTtf(codePoint = 0x1f600): Buffer {
  // COLR v0: one base glyph (id 1) -> two layers {glyph 2, palette 0}, {glyph 3, palette 1}.
  const colr = Buffer.alloc(28);
  colr.writeUInt16BE(0, 0); // version
  colr.writeUInt16BE(1, 2); // numBaseGlyphRecords
  colr.writeUInt32BE(14, 4); // baseGlyphRecordsOffset
  colr.writeUInt32BE(20, 8); // layerRecordsOffset
  colr.writeUInt16BE(2, 12); // numLayerRecords
  colr.writeUInt16BE(1, 14); // baseGlyph[0].glyphID
  colr.writeUInt16BE(0, 16); // baseGlyph[0].firstLayerIndex
  colr.writeUInt16BE(2, 18); // baseGlyph[0].numLayers
  colr.writeUInt16BE(2, 20); // layer[0].glyphID
  colr.writeUInt16BE(0, 22); // layer[0].paletteIndex
  colr.writeUInt16BE(3, 24); // layer[1].glyphID
  colr.writeUInt16BE(1, 26); // layer[1].paletteIndex
  return colorFontShell(colr, codePoint);
}

// A COLR v1 color font: base glyph 1 (at `codePoint`) is a PaintColrLayers of two PaintGlyphs -
// glyph 2 filled SOLID (palette 0, red), glyph 3 filled with a LINEAR GRADIENT (palette 0 -> 1,
// red -> blue). Exercises the v1 paint-graph walk end to end.
// `stop1Alpha` below 1 makes the gradient's stops differ in alpha (a soft mask, sampled colors).
export function buildColorV1Ttf(codePoint = 0x1f600, stop1Alpha = 1): Buffer {
  const colr = Buffer.alloc(110);
  const u24 = (v: number, o: number): void => {
    colr.writeUInt8((v >> 16) & 0xff, o);
    colr.writeUInt8((v >> 8) & 0xff, o + 1);
    colr.writeUInt8(v & 0xff, o + 2);
  };

  colr.writeUInt16BE(1, 0); // version 1 (v0 record counts/offsets left 0)
  colr.writeUInt32BE(34, 14); // baseGlyphListOffset
  colr.writeUInt32BE(50, 18); // layerListOffset

  // BaseGlyphList @34: 1 record { glyphID 1 -> paint at rel offset 10 (COLR 44) }.
  colr.writeUInt32BE(1, 34); // numBaseGlyphPaintRecords
  colr.writeUInt16BE(1, 38); // glyphID
  colr.writeUInt32BE(10, 40); // paintOffset (rel to BaseGlyphList)

  // PaintColrLayers @44: 2 layers starting at LayerList index 0.
  colr.writeUInt8(1, 44); // format
  colr.writeUInt8(2, 45); // numLayers
  colr.writeUInt32BE(0, 46); // firstLayerIndex

  // LayerList @50: 2 paint offsets (rel to LayerList) -> PaintGlyphs at COLR 62 and 68.
  colr.writeUInt32BE(2, 50); // numLayers
  colr.writeUInt32BE(12, 54); // -> 62
  colr.writeUInt32BE(18, 58); // -> 68

  // PaintGlyph @62: glyph 2, fill at rel offset 12 (COLR 74 = PaintSolid).
  colr.writeUInt8(10, 62);
  u24(12, 63);
  colr.writeUInt16BE(2, 66); // glyphID

  // PaintGlyph @68: glyph 3, fill at rel offset 11 (COLR 79 = PaintLinearGradient).
  colr.writeUInt8(10, 68);
  u24(11, 69);
  colr.writeUInt16BE(3, 72); // glyphID

  // PaintSolid @74: palette 0, alpha 1.0.
  colr.writeUInt8(2, 74);
  colr.writeUInt16BE(0, 75); // paletteIndex
  colr.writeUInt16BE(16384, 77); // alpha F2Dot14 = 1.0

  // PaintLinearGradient @79: color line at rel offset 16 (COLR 95), p0 (0,0) -> p1 (0,100).
  colr.writeUInt8(4, 79);
  u24(16, 80);
  colr.writeInt16BE(0, 83); // x0
  colr.writeInt16BE(0, 85); // y0
  colr.writeInt16BE(0, 87); // x1
  colr.writeInt16BE(100, 89); // y1
  colr.writeInt16BE(1, 91); // x2 (rotation vector, unused by our axial mapping)
  colr.writeInt16BE(0, 93); // y2

  // ColorLine @95: pad, 2 stops - 0.0 palette 0 (red), 1.0 palette 1 (blue).
  colr.writeUInt8(0, 95); // extend = pad
  colr.writeUInt16BE(2, 96); // numStops
  colr.writeInt16BE(0, 98); // stop0 offset 0.0
  colr.writeUInt16BE(0, 100); // stop0 paletteIndex
  colr.writeInt16BE(16384, 102); // stop0 alpha 1.0
  colr.writeInt16BE(16384, 104); // stop1 offset 1.0
  colr.writeUInt16BE(1, 106); // stop1 paletteIndex
  colr.writeInt16BE(Math.round(stop1Alpha * 16384), 108); // stop1 alpha

  return colorFontShell(colr, codePoint);
}

// A COLR v1 font whose base glyph is a PaintScale(1.5) -> PaintGlyph(square) -> PaintSolid(red).
// Exercises the transform threading: getColorGlyph should return the layer with transform
// [1.5, 0, 0, 1.5, 0, 0].
export function buildColorV1TransformTtf(codePoint = 0x1f600): Buffer {
  const colr = Buffer.alloc(63);
  const u24 = (v: number, o: number): void => {
    colr.writeUInt8((v >> 16) & 0xff, o);
    colr.writeUInt8((v >> 8) & 0xff, o + 1);
    colr.writeUInt8(v & 0xff, o + 2);
  };
  colr.writeUInt16BE(1, 0); // version 1
  colr.writeUInt32BE(34, 14); // baseGlyphListOffset (no LayerList needed for a single layer)

  // BaseGlyphList @34: glyph 1 -> paint at rel 10 (COLR 44).
  colr.writeUInt32BE(1, 34);
  colr.writeUInt16BE(1, 38);
  colr.writeUInt32BE(10, 40);

  // PaintScale @44: scaleX = scaleY = 1.5, child at rel 8 (COLR 52).
  colr.writeUInt8(16, 44);
  u24(8, 45);
  colr.writeInt16BE(24576, 48); // 1.5 in F2Dot14
  colr.writeInt16BE(24576, 50);

  // PaintGlyph @52: glyph 2, fill at rel 6 (COLR 58).
  colr.writeUInt8(10, 52);
  u24(6, 53);
  colr.writeUInt16BE(2, 56);

  // PaintSolid @58: palette 0, alpha 1.0.
  colr.writeUInt8(2, 58);
  colr.writeUInt16BE(0, 59);
  colr.writeInt16BE(16384, 61);

  return colorFontShell(colr, codePoint);
}

// Wraps a COLR table (v0 or v1) into a full color font: 4 glyphs (.notdef, an empty base at
// `codePoint`, then a square and a curve as layer outlines) plus a CPAL palette [red, blue].
function colorFontShell(colr: Buffer, codePoint: number): Buffer {
  const head = Buffer.alloc(54);
  head.writeUInt16BE(1000, 18); // unitsPerEm

  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(4, 4); // numGlyphs: .notdef, base, 2 layer glyphs

  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(4, 34); // numberOfHMetrics

  const hmtx = Buffer.alloc(16);
  hmtx.writeUInt16BE(1000, 4); // base glyph advance (the others reuse it via last-advance rule)

  // glyf: glyph 0 empty, glyph 1 empty (base), glyph 2 square (34 bytes), glyph 3 curve (30 bytes).
  const glyf = Buffer.concat([squareGlyf(), quadGlyf()]);

  // loca (short, offsets / 2): [g0, g1, g2, g3, end] = byte [0, 0, 0, 34, 64].
  const loca = Buffer.alloc(10);
  [0, 0, 0, 34, 64].forEach((byteOffset, i) => loca.writeUInt16BE(byteOffset / 2, i * 2));

  // cmap format 12: codePoint -> base glyph 1.
  const sub = Buffer.alloc(28);
  sub.writeUInt16BE(12, 0);
  sub.writeUInt32BE(28, 4);
  sub.writeUInt32BE(1, 12);
  sub.writeUInt32BE(codePoint, 16);
  sub.writeUInt32BE(codePoint, 20);
  sub.writeUInt32BE(1, 24); // startGlyphID = 1 (the base glyph)
  const cmapHeader = Buffer.alloc(12);
  cmapHeader.writeUInt16BE(1, 2);
  cmapHeader.writeUInt16BE(3, 4);
  cmapHeader.writeUInt16BE(10, 6);
  cmapHeader.writeUInt32BE(12, 8);
  const cmap = Buffer.concat([cmapHeader, sub]);

  // CPAL v0: palette 0 = [red, blue]. Color records are BGRA bytes.
  const cpal = Buffer.alloc(22);
  cpal.writeUInt16BE(0, 0); // version
  cpal.writeUInt16BE(2, 2); // numPaletteEntries
  cpal.writeUInt16BE(1, 4); // numPalettes
  cpal.writeUInt16BE(2, 6); // numColorRecords
  cpal.writeUInt32BE(14, 8); // colorRecordsArrayOffset
  cpal.writeUInt16BE(0, 12); // colorRecordIndices[0]
  [0x00, 0x00, 0xff, 0xff].forEach((byte, i) => cpal.writeUInt8(byte, 14 + i)); // red  (B,G,R,A)
  [0xff, 0x00, 0x00, 0xff].forEach((byte, i) => cpal.writeUInt8(byte, 18 + i)); // blue (B,G,R,A)

  return assembleTtf([
    ["head", head],
    ["maxp", maxp],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["cmap", cmap],
    ["loca", loca],
    ["glyf", glyf],
    ["COLR", colr],
    ["CPAL", cpal],
  ]);
}

// A color emoji font with four SEQUENCES ligated under ccmp and script DFLT, as Twemoji does: the flag
// 🇩🇪, 👨‍👩 and the keycaps 1️⃣ and *️⃣ all become glyph 1 (a COLR base of two layers, advance 1000). The parts on
// their own are plain, uncolored squares of advance 600 (ZWJ, VS16 and the keycap mark 0), so a test can
// tell one glyph from its pieces by width and by ink.
// `vs16: false` leaves VS16 out of the font, as Noto does: its keycaps ligate without it.
export function buildEmojiSequenceTtf(
  script = "DFLT",
  feature = "ccmp",
  vs16 = true,
  kernParts = 0, // a legacy `kern` pair 🇩-🇪 in font units, the parts of the flag
): Buffer {
  const head = Buffer.alloc(54);
  head.writeUInt16BE(1000, 18);

  // .notdef, base, square, curve, 🇩, 🇪, 👨, 👩, ZWJ, 1, VS16, keycap, *
  const advances = [0, 1000, 1000, 1000, 600, 600, 600, 600, 0, 600, 0, 0, 600];
  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(advances.length, 4);
  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(advances.length, 34);
  const hmtx = Buffer.alloc(advances.length * 4);
  advances.forEach((a, i) => hmtx.writeUInt16BE(a, i * 4));

  const loca = Buffer.alloc((advances.length + 1) * 2);
  // Glyph i spans loca[i]..loca[i+1]: the four parts, the 1 and the * each get their own square.
  const glyf = Buffer.concat([squareGlyf(), quadGlyf(), ...Array.from({ length: 6 }, squareGlyf)]);
  [0, 0, 0, 34, 64, 98, 132, 166, 200, 200, 234, 234, 234, 268].forEach((b, i) =>
    loca.writeUInt16BE(b / 2, i * 2),
  );

  // cmap format 12, sorted groups.
  const groups: [number, number, number][] = [
    [0x2a, 0x2a, 12],
    [0x31, 0x31, 9],
    [0x200d, 0x200d, 8],
    [0x20e3, 0x20e3, 11],
    [0x2764, 0x2764, 1], // ❤ is the color glyph itself, ❤️ a VS16 no lookup consumes
    ...(vs16 ? [[0xfe0f, 0xfe0f, 10] as [number, number, number]] : []),
    [0x1f1e9, 0x1f1ea, 4],
    [0x1f468, 0x1f469, 6],
  ];
  const sub = Buffer.alloc(16 + groups.length * 12);
  sub.writeUInt16BE(12, 0);
  sub.writeUInt32BE(sub.length, 4);
  sub.writeUInt32BE(groups.length, 12);
  groups.forEach(([lo, hi, glyph], i) => {
    sub.writeUInt32BE(lo, 16 + i * 12);
    sub.writeUInt32BE(hi, 20 + i * 12);
    sub.writeUInt32BE(glyph, 24 + i * 12);
  });
  const cmapHeader = Buffer.alloc(12);
  cmapHeader.writeUInt16BE(1, 2);
  cmapHeader.writeUInt16BE(3, 4);
  cmapHeader.writeUInt16BE(10, 6);
  cmapHeader.writeUInt32BE(12, 8);
  const cmap = Buffer.concat([cmapHeader, sub]);

  // 🇩 + 🇪, 👨 + ZWJ + 👩, 1 + VS16 + keycap and * + VS16 + keycap -> 1.
  const gsub = buildGsub(
    [{ tag: feature, lookups: [0] }],
    [
      {
        type: 4,
        subtables: [
          ligature(coverage1([4, 6, 9, 12]), [
            [[1, 5]],
            [[1, 8, 7]],
            ...Array(2).fill([[1, ...(vs16 ? [10] : []), 11]]),
          ]),
        ],
      },
    ],
    false,
    script,
  );

  // COLR v0: base glyph 1 -> layers {2, palette 0}, {3, palette 1}.
  const colr = Buffer.alloc(28);
  colr.writeUInt16BE(1, 2);
  colr.writeUInt32BE(14, 4);
  colr.writeUInt32BE(20, 8);
  colr.writeUInt16BE(2, 12);
  colr.writeUInt16BE(1, 14);
  colr.writeUInt16BE(0, 16);
  colr.writeUInt16BE(2, 18);
  colr.writeUInt16BE(2, 20);
  colr.writeUInt16BE(0, 22);
  colr.writeUInt16BE(3, 24);
  colr.writeUInt16BE(1, 26);

  const cpal = Buffer.alloc(22);
  cpal.writeUInt16BE(2, 2);
  cpal.writeUInt16BE(1, 4);
  cpal.writeUInt16BE(2, 6);
  cpal.writeUInt32BE(14, 8);
  [0x00, 0x00, 0xff, 0xff].forEach((byte, i) => cpal.writeUInt8(byte, 14 + i));
  [0xff, 0x00, 0x00, 0xff].forEach((byte, i) => cpal.writeUInt8(byte, 18 + i));

  return assembleTtf([
    ["head", head],
    ["maxp", maxp],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["cmap", cmap],
    ["loca", loca],
    ["glyf", glyf],
    ["GSUB", Buffer.from(gsub)],
    ["COLR", colr],
    ["CPAL", cpal],
    ...(kernParts ? [["kern", kernPair(4, 5, kernParts)] as [string, Buffer]] : []),
  ]);
}

function kernPair(left: number, right: number, value: number): Buffer {
  const kern = Buffer.alloc(24);
  kern.writeUInt16BE(1, 2); // nTables
  kern.writeUInt16BE(20, 6); // subtable length
  kern.writeUInt16BE(0x0001, 8); // horizontal, format 0
  kern.writeUInt16BE(1, 10); // nPairs
  kern.writeUInt16BE(left, 18);
  kern.writeUInt16BE(right, 20);
  kern.writeInt16BE(value, 22);
  return kern;
}

// A metric-only TTF whose cmap has TWO Unicode subtables: a (3,1) format-4 for the BMP (maps 'A'
// -> glyph 1) and a (3,10) format-12 for astral code points (maps `astral` -> glyph 2). Guards that
// the parser reads BOTH subtables, not just the first - otherwise astral chars resolve to .notdef.
export function buildDualCmapTtf(astral = 0x1f600): Buffer {
  const head = Buffer.alloc(54);
  head.writeUInt16BE(1000, 18);

  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(3, 4); // .notdef, 'A', astral

  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(3, 34);

  const hmtx = Buffer.alloc(12);
  [0, 500, 700].forEach((a, i) => hmtx.writeUInt16BE(a, i * 4));

  // format-4 subtable (32 bytes): one segment {0x41 -> glyph 1} plus the 0xFFFF terminator.
  const f4 = Buffer.alloc(32);
  f4.writeUInt16BE(4, 0); // format
  f4.writeUInt16BE(32, 2); // length
  f4.writeUInt16BE(4, 6); // segCountX2 (2 segments)
  [0x41, 0xffff].forEach((v, i) => f4.writeUInt16BE(v, 14 + i * 2)); // endCodes
  [0x41, 0xffff].forEach((v, i) => f4.writeUInt16BE(v, 20 + i * 2)); // startCodes (after +2 pad)
  [65472, 1].forEach((v, i) => f4.writeUInt16BE(v, 24 + i * 2)); // idDeltas: 0x41 + 65472 = 1 (mod 2^16)

  // format-12 subtable (28 bytes): one group {astral -> glyph 2}.
  const f12 = Buffer.alloc(28);
  f12.writeUInt16BE(12, 0);
  f12.writeUInt32BE(28, 4);
  f12.writeUInt32BE(1, 12);
  f12.writeUInt32BE(astral, 16);
  f12.writeUInt32BE(astral, 20);
  f12.writeUInt32BE(2, 24); // startGlyphID = 2

  // cmap header with two subtable records: (3,1) -> f4 at 20, (3,10) -> f12 at 52.
  const header = Buffer.alloc(20);
  header.writeUInt16BE(2, 2); // numTables
  header.writeUInt16BE(3, 4); // record 0: platformID
  header.writeUInt16BE(1, 6); // record 0: encodingID (BMP)
  header.writeUInt32BE(20, 8); // record 0: subtable offset
  header.writeUInt16BE(3, 12); // record 1: platformID
  header.writeUInt16BE(10, 14); // record 1: encodingID (full Unicode)
  header.writeUInt32BE(52, 16); // record 1: subtable offset
  const cmap = Buffer.concat([header, f4, f12]);

  return assembleTtf([
    ["head", head],
    ["maxp", maxp],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["cmap", cmap],
  ]);
}

// Lays the given tables into a valid sfnt: offset table, 16-byte directory entries, then the
// 4-byte-aligned table bodies.
function assembleTtf(tables: [string, Buffer][]): Buffer {
  const offsetTable = Buffer.alloc(12);
  offsetTable.writeUInt32BE(0x00010000, 0);
  offsetTable.writeUInt16BE(tables.length, 4);

  const dir = Buffer.alloc(16 * tables.length);
  const body: Buffer[] = [];
  let offset = 12 + dir.length;
  tables.forEach(([tag, buf], i) => {
    dir.write(tag, i * 16, "latin1");
    dir.writeUInt32BE(offset, i * 16 + 8);
    dir.writeUInt32BE(buf.length, i * 16 + 12);
    body.push(buf);
    offset += buf.length;
    const pad = (4 - (buf.length % 4)) % 4;
    if (pad) {
      body.push(Buffer.alloc(pad));
      offset += pad;
    }
  });

  return Buffer.concat([offsetTable, dir, ...body]);
}

// A font that SHAPES and KERNS: GSUB `latn`/`liga` merges A(1)+B(2) into glyph 4, and a `kern` table
// kerns that ligature against the space (3). Both halves together, because kerning a shaped run reads
// the pairs off the glyphs shaping produced, not off the characters.
export function buildLigatureTtf(kernValue = -80, kernRight = 3): Buffer {
  const gsub = Buffer.from(
    buildGsub(
      [{ tag: "liga", lookups: [0] }],
      [{ type: 4, subtables: [ligature(coverage1([1]), [[[4, 2]]])] }],
      false,
      "latn",
    ),
  );

  // kern: one pair, the ligature (4) before `kernRight` - the space (3) by default, or A (1).
  const kern = Buffer.alloc(24);
  kern.writeUInt16BE(0, 0);
  kern.writeUInt16BE(1, 2);
  kern.writeUInt16BE(0, 4);
  kern.writeUInt16BE(20, 6);
  kern.writeUInt16BE(0x0001, 8);
  kern.writeUInt16BE(1, 10);
  kern.writeUInt16BE(4, 18);
  kern.writeUInt16BE(kernRight, 20);
  kern.writeInt16BE(kernValue, 22);

  return assembleTtf([...baseTables([0, 500, 700, 250, 600]), ["GSUB", gsub], ["kern", kern]]);
}

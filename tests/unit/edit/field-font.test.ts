import { describe, it, expect } from "vitest";
import { endcmapAt, keptEntries, readToUnicode } from "../../../src/lib/edit/field-font.ts";
import type { PdfObject } from "../../../src/lib/edit/objects.ts";
import { coverFieldText } from "../../../src/lib/forms/appearance.ts";
import { FontStyle } from "../../../src/lib/common/font-style.ts";
import { testMetrics } from "../support/metrics.ts";

// What another producer's ToUnicode may hold, read back so a fill can extend it without losing a line.
describe("readToUnicode", () => {
  it("reads bfchar, astral pairs included", () => {
    const map = readToUnicode("1 beginbfchar\n<0003> <D83DDE00>\nendbfchar");
    expect(map.get(3)).toEqual([0x1f600]);
  });

  it("reads a bfrange counting up from its first destination", () => {
    const map = readToUnicode("1 beginbfrange\n<0010> <0012> <0041>\nendbfrange");
    expect([...map]).toEqual([
      [0x10, [0x41]],
      [0x11, [0x42]],
      [0x12, [0x43]],
    ]);
  });

  it("reads a bfrange with one destination per glyph", () => {
    const map = readToUnicode("1 beginbfrange\n<0020> <0021> [<00660069> <0041>]\nendbfrange");
    expect(map.get(0x20)).toEqual([0x66, 0x69]);
    expect(map.get(0x21)).toEqual([0x41]);
  });
});

describe("readToUnicode - what a hostile or unusual file may hold", () => {
  it("allows whitespace inside a hex string", () => {
    expect(readToUnicode("1 beginbfchar\n<00 03> <00 41>\nendbfchar").get(3)).toEqual([0x41]);
    expect(readToUnicode("1 beginbfrange\n<00 10> <00 11> <00 41>\nendbfrange").get(0x11)).toEqual([
      0x42,
    ]);
  });

  it("refuses a range past two-byte codes instead of expanding it", () => {
    const started = performance.now();
    const map = readToUnicode("1 beginbfrange\n<00000000> <FFFFFFFF> <0041>\nendbfrange");
    expect(map.size).toBe(0);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("refuses a range that runs backwards", () => {
    expect(readToUnicode("1 beginbfrange\n<0012> <0010> <0041>\nendbfrange").size).toBe(0);
  });
});

describe("readToUnicode - comments and short hex", () => {
  it("skips a comment between operands, hex in it included", () => {
    const map = readToUnicode(
      "2 beginbfchar\n<0001> % was <00FF>\n<0041>\n% a whole line <0009> <0058>\n<0002> <0042>\nendbfchar",
    );
    expect([...map]).toEqual([
      [1, [0x41]],
      [2, [0x42]],
    ]);
  });

  it("reads an odd digit count as if a 0 followed: <041> is U+0410", () => {
    expect(readToUnicode("1 beginbfchar\n<0001> <041>\nendbfchar").get(1)).toEqual([0x410]);
  });
});

describe("endcmapAt", () => {
  it("finds the operator, not the word in a comment or a string after it", () => {
    const cmap =
      "begincmap\n1 beginbfchar\n<0001> <0041>\nendbfchar\nendcmap\n% endcmap\n(endcmap) pop\n";
    expect(endcmapAt(cmap)).toBe(cmap.indexOf("endcmap\n%"));
  });

  it("is -1 when there is none", () => {
    expect(endcmapAt("% endcmap\n(endcmap)")).toBe(-1);
  });
});

describe("a field face never draws a soft hyphen as itself", () => {
  it("drops it on one line, keeps it as a break on several where the font has a hyphen", () => {
    const m = testMetrics();
    expect(coverFieldText("ab­cd", "Helvetica", FontStyle.Normal, m).text).toBe("abcd");
    expect(coverFieldText("ab­cd", "Helvetica", FontStyle.Normal, m, true).text).toBe("ab­cd");
    const noHyphen = testMetrics({ hasGlyph: (cp) => cp !== 0x2d });
    expect(coverFieldText("ab­cd", "X", FontStyle.Normal, noHyphen, true).text).toBe("abcd");
  });
});

describe("reading a hostile CMap takes bounded time", () => {
  const fast = (run: () => unknown) => {
    const started = performance.now();
    run();
    return performance.now() - started;
  };

  it("many full-width ranges", () => {
    const ranges = "<0000> <FFFF> <0041>\n".repeat(400);
    expect(fast(() => readToUnicode(`400 beginbfrange\n${ranges}endbfrange`))).toBeLessThan(300);
  });

  it("sections that never end", () => {
    expect(fast(() => readToUnicode("1 beginbfchar\n".repeat(20000)))).toBeLessThan(300);
  });

  it("hex strings that never close", () => {
    expect(fast(() => readToUnicode("1 beginbfchar\n" + "<0041 ".repeat(100000)))).toBeLessThan(
      300,
    );
  });

  it("strings that never close", () => {
    expect(fast(() => endcmapAt("(".repeat(20000) + "endcmap"))).toBeLessThan(300);
  });
});

describe("keptEntries - a rewritten ToUnicode keeps its dictionary", () => {
  const name = (n: string) => ({ kind: "name", name: n }) as const;

  it("keeps /UseCMap and the like, drops what described the old encoding", () => {
    const kept = keptEntries(
      new Map<string, PdfObject>([
        ["Length", 120],
        ["Filter", name("FlateDecode")],
        ["Type", name("CMap")],
        ["UseCMap", name("Identity-H")],
      ]),
    );
    expect(kept).toBe("/Type /CMap /UseCMap /Identity-H ");
  });

  it("leaves the stream alone when an entry holds a string", () => {
    const info = {
      kind: "dict",
      map: new Map([["Registry", { kind: "string", bytes: new Uint8Array([65]) }]]),
    };
    expect(keptEntries(new Map<string, PdfObject>([["CIDSystemInfo", info as PdfObject]]))).toBe(
      undefined,
    );
  });
});

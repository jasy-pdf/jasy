import { describe, it, expect } from "vitest";
import { readToUnicode } from "../../../src/lib/edit/field-font.ts";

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

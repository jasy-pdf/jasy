import { describe, it, expect } from "vitest";
import { ASTRAL_BIDI } from "../../../src/lib/text/bidi-astral.ts";

// The table is generated (scripts/gen-bidi-astral.mjs); these pin it to what the UCD says.
const classOf = (cp: number) => ASTRAL_BIDI.find(([a, b]) => cp >= a && cp <= b)?.[2] ?? "L";

describe("the astral bidi table", () => {
  it("is sorted and its ranges never overlap - the lookup is a binary search", () => {
    for (let i = 1; i < ASTRAL_BIDI.length; i++) {
      expect(ASTRAL_BIDI[i]![0]).toBeGreaterThan(ASTRAL_BIDI[i - 1]![1]);
    }
  });

  it("says what the UCD says", () => {
    expect(classOf(0x1e900)).toBe("R"); // ADLAM CAPITAL LETTER ALIF
    expect(classOf(0x1e944)).toBe("NSM"); // ADLAM ALIF LENGTHENER
    expect(classOf(0x10d00)).toBe("AL"); // HANIFI ROHINGYA LETTER A
    expect(classOf(0x10d30)).toBe("AN"); // HANIFI ROHINGYA DIGIT ZERO
    expect(classOf(0x10900)).toBe("R"); // PHOENICIAN LETTER ALF
  });
});

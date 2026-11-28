import { describe, it, expect } from "vitest";
import { coverFieldText } from "../../../src/lib/forms/appearance.ts";
import { FontStyle } from "../../../src/lib/common/font-style.ts";
import { testMetrics } from "../support/metrics.ts";

describe("a field face never draws a soft hyphen as itself", () => {
  it("drops it on one line, keeps it as a break on several where the font has a hyphen", () => {
    const m = testMetrics();
    expect(coverFieldText("ab­cd", "Helvetica", FontStyle.Normal, m).text).toBe("abcd");
    expect(coverFieldText("ab­cd", "Helvetica", FontStyle.Normal, m, true).text).toBe("ab­cd");
    const noHyphen = testMetrics({ hasGlyph: (cp) => cp !== 0x2d });
    expect(coverFieldText("ab­cd", "X", FontStyle.Normal, noHyphen, true).text).toBe("abcd");
  });
});

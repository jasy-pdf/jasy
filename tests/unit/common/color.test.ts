import { describe, it, expect, vi } from "vitest";
import { Color } from "../../../src/lib/common/color";

describe("Color Class", () => {
  it("should initialize with valid RGB values", () => {
    const color = new Color(100, 150, 200);
    expect(color.toArray()).toEqual([100, 150, 200]);
  });

  it("clamps a channel beyond 0-255 as CSS does, without a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(new Color(-50, 50, 255).toArray()).toEqual([0, 50, 255]);
    expect(new Color(100, 300, 255).toArray()).toEqual([100, 255, 255]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("names a channel or an alpha that is no number", () => {
    expect(() => new Color(NaN, 0, 0)).toThrow(/Invalid color: red is NaN/);
    expect(() => new Color(0, Infinity, 0)).toThrow(/Invalid color: green is Infinity/);
    expect(() => new Color(0, 0, 0, NaN)).toThrow(/Invalid color: alpha is NaN/);
  });

  it("should return a PDF-compatible color string", () => {
    const color = new Color(100, 150, 200);
    const pdfColorString = color.toPDFColorString();
    expect(pdfColorString).toBe("0.392 0.588 0.784");
  });

  it("should handle edge cases of RGB values correctly", () => {
    // Test min edge cases
    const minColor = new Color(0, 0, 0);
    expect(minColor.toArray()).toEqual([0, 0, 0]);

    // Test max edge cases
    const maxColor = new Color(255, 255, 255);
    expect(maxColor.toArray()).toEqual([255, 255, 255]);
  });
});

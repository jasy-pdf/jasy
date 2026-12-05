export class Color {
  private r: number;
  private g: number;
  private b: number;
  // 0 = fully transparent, 1 = fully opaque. Real transparency is realized at the
  // backend via an ExtGState (/ca fill, /CA stroke); the RGB string stays alpha-free.
  private alpha: number;

  constructor(r: number, g: number, b: number, alpha: number = 1) {
    this.r = this.clampColorValue(r, "r");
    this.g = this.clampColorValue(g, "g");
    this.b = this.clampColorValue(b, "b");
    this.alpha = Math.max(0, Math.min(1, alpha));
  }

  /** Opacity in 0..1 (1 = opaque). */
  getAlpha(): number {
    return this.alpha;
  }

  /** True when the color is not fully opaque and needs an ExtGState to render. */
  isTransparent(): boolean {
    return this.alpha < 1;
  }

  /**
   * Ensures that the color value is between 0 and 255. If the value is outside of this range,
   * it is clamped to the nearest valid value (0 or 255), and a warning is logged.
   *
   * @param value The color value to be clamped.
   * @param channel The color channel being adjusted ('r', 'g', or 'b').
   * @returns The clamped value between 0 and 255.
   */
  private clampColorValue(value: number, channel: string): number {
    if (value < 0 || value > 255) {
      console.warn(
        `Warning: ${channel} value ${value} is out of range (0-255). Clamping to valid range.`,
      );
    }
    return Math.max(0, Math.min(255, value));
  }

  // Returns the color as array `[number, number, number]`
  toArray(): [number, number, number] {
    return [this.r, this.g, this.b];
  }

  // Returns a PDF compatible color string
  toPDFColorString(): string {
    const [r, g, b] = this.toArray();
    return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)}`;
  }
}

export class Color {
  private r: number;
  private g: number;
  private b: number;
  // 0 = fully transparent, 1 = fully opaque. Real transparency is realized at the
  // backend via an ExtGState (/ca fill, /CA stroke); the RGB string stays alpha-free.
  private alpha: number;

  constructor(r: number, g: number, b: number, alpha: number = 1) {
    this.r = channel(r, "red");
    this.g = channel(g, "green");
    this.b = channel(b, "blue");
    if (!Number.isFinite(alpha)) throw new Error(`Invalid color: alpha is ${alpha}.`);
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

/** Beyond 0-255 is clamped, as CSS clamps `rgb(300, 0, 0)` to full red; no number at all is a bug. */
function channel(value: number, name: string): number {
  if (!Number.isFinite(value)) throw new Error(`Invalid color: ${name} is ${value}.`);
  return Math.max(0, Math.min(255, value));
}

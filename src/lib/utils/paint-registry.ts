import type { Gradient } from "../ir/display-list.ts";
import { extGStateDict, gradientObjects, type ObjectSink } from "./gradient-shading.ts";

/**
 * The transparency states and gradient shadings one content stream paints with, by the resource name
 * it uses for them: a page's, or a form field face's own. Their objects go to `sink`.
 */
export class PaintRegistry {
  // alpha pair (or soft mask) -> resource name + object number
  private readonly states = new Map<string, { name: string; objectNumber: number }>();
  private readonly shadings = new Map<string, number>();

  constructor(private readonly sink: ObjectSink) {}

  /** A transparency state, deduped by its alphas: `fillAlpha` -> /ca, `strokeAlpha` -> /CA. */
  registerExtGState(fillAlpha: number, strokeAlpha: number): string {
    const ca = fillAlpha.toFixed(3);
    const CA = strokeAlpha.toFixed(3);
    const key = `${ca}:${CA}`;
    const existing = this.states.get(key);
    if (existing) return existing.name;
    const name = `GS${this.states.size + 1}`;
    this.states.set(key, { name, objectNumber: this.sink.add(extGStateDict(ca, CA)) });
    return name;
  }

  /**
   * A gradient as a shading, plus the transparency state that gives it its opacity, if it has one
   * (`gradientObjects`). Not deduped: each carries its own coordinates, so two calls rarely match.
   */
  registerGradient(g: Gradient): { shading: string; gs?: string } {
    const { shading: objectNumber, alpha, smask } = gradientObjects(g, this.sink);
    const shading = `Sh${this.shadings.size + 1}`;
    this.shadings.set(shading, objectNumber);
    if (smask === undefined)
      return alpha !== undefined && alpha < 1
        ? { shading, gs: this.registerExtGState(alpha, 1) }
        : { shading };
    const name = `GS${this.states.size + 1}`;
    this.states.set(`smask:${smask}`, { name, objectNumber: smask });
    return { shading, gs: name };
  }

  /** Resource name -> object number of every transparency state. */
  extGStates(): Map<string, number> {
    return new Map([...this.states.values()].map((s) => [s.name, s.objectNumber]));
  }

  /** Resource name -> object number of every shading. */
  shadingObjects(): Map<string, number> {
    return this.shadings;
  }

  /** Both, as `/Resources` entries; "" when nothing was painted. */
  resources(): string {
    const dict = (key: string, entries: Map<string, number>) =>
      entries.size === 0
        ? ""
        : ` /${key} << ${[...entries].map(([n, o]) => `/${n} ${o} 0 R`).join(" ")} >>`;
    return `${dict("ExtGState", this.extGStates())}${dict("Shading", this.shadings)}`;
  }
}

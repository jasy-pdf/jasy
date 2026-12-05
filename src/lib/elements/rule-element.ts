import { Color } from "../common/color.ts";
import { BoxConstraints, Offset, Size } from "../layout/box-constraints.ts";
import { resolveEdges, type EdgeSpecs } from "../layout/insets.ts";
import { LayoutContext, SizedPDFElement } from "./pdf-element.ts";

interface RuleElementParams {
  /** Run down the height instead of across the width. */
  vertical?: boolean;
  color: Color;
  thickness: number;
  /** Space around the line, `[top, right, bottom, left]`; a percentage resolves against the width. */
  margin: EdgeSpecs;
}

/** Where the line runs, relative to the rule's own top-left. */
interface Run {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * A divider line inside its margin. Horizontal it spans the width it is offered; vertical it spans the
 * height it is offered - a Row stretches it to the row, and measured on its own it is 0, so it never
 * makes the row taller. The line takes no room of its own: its stroke is centered on where it
 * runs, so the margin is the rule's whole extent across the line.
 */
export class RuleElement extends SizedPDFElement {
  override displayName(): string {
    // A subclass is named by its own class, as everywhere else.
    if (this.constructor !== RuleElement) return super.displayName();
    return this.vertical ? "VerticalDivider" : "Divider";
  }

  private readonly vertical: boolean;
  private readonly color: Color;
  private readonly thickness: number;
  private readonly margin: EdgeSpecs;
  private run: Run = { x1: 0, y1: 0, x2: 0, y2: 0 };

  constructor({ vertical = false, color, thickness, margin }: RuleElementParams) {
    super({ x: 0, y: 0 });
    this.vertical = vertical;
    this.color = color;
    this.thickness = thickness;
    this.margin = margin;
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, _ctx: LayoutContext): Size {
    const { size, run } = this.geometry(constraints);
    this.x = offset.x;
    this.y = offset.y;
    this.width = size.width;
    this.height = size.height;
    this.run = run;
    return size;
  }

  protected override computeSize(constraints: BoxConstraints): Size {
    return this.geometry(constraints).size;
  }

  /** The one sizing path, for measuring and laying out alike. */
  private geometry(constraints: BoxConstraints): { size: Size; run: Run } {
    if (this.vertical) {
      const base = constraints.hasBoundedWidth ? constraints.maxWidth : 0;
      const [top, right, bottom, left] = resolveEdges(this.margin, base);
      const height = constraints.hasBoundedHeight ? constraints.maxHeight : 0;
      return {
        size: constraints.constrain({ width: left + right, height }),
        run: { x1: left, y1: top, x2: left, y2: Math.max(top, height - bottom) },
      };
    }
    if (!constraints.hasBoundedWidth) {
      throw new Error(
        "A Divider must be placed inside a parent that defines its width (a Column, a Box)",
      );
    }
    const width = constraints.maxWidth;
    const [top, right, bottom, left] = resolveEdges(this.margin, width);
    return {
      size: constraints.constrain({ width, height: top + bottom }),
      run: { x1: left, y1: top, x2: left + Math.max(0, width - left - right), y2: top },
    };
  }

  override getProps() {
    return {
      x: this.x,
      y: this.y,
      run: this.run,
      color: this.color,
      thickness: this.thickness,
    };
  }
}

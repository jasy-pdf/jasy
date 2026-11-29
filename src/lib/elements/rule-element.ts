import { Color } from "../common/color.ts";
import { BoxConstraints, Offset, Size } from "../layout/box-constraints.ts";
import { resolveEdges, type EdgeSpecs } from "../layout/insets.ts";
import { LayoutContext, SizedPDFElement } from "./pdf-element.ts";

interface RuleElementParams {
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
 * A divider line inside its margin, spanning the width it is offered. The line takes no room of its
 * own: its stroke is centered on where it runs, so the margin is the rule's whole extent across it.
 */
export class RuleElement extends SizedPDFElement {
  private readonly color: Color;
  private readonly thickness: number;
  private readonly margin: EdgeSpecs;
  private run: Run = { x1: 0, y1: 0, x2: 0, y2: 0 };

  constructor({ color, thickness, margin }: RuleElementParams) {
    super({ x: 0, y: 0 });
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
    if (!constraints.hasBoundedWidth) {
      throw new Error(
        "A Divider must be placed inside a parent that defines its width (a Column, a Box)",
      );
    }
    const width = constraints.maxWidth;
    const [top, right, bottom, left] = resolveEdges(this.margin, width);
    return {
      size: { width, height: top + bottom },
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

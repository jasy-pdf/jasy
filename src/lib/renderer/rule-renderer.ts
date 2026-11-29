import type { RenderScope } from "../utils/renderer-registry.ts";
import type { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import type { RuleElement } from "../elements/rule-element.ts";
import type { IRNode } from "../ir/display-list.ts";

export class RuleRenderer {
  static async render(
    rule: RuleElement,
    _objectManager: PDFObjectManager,
    scope: RenderScope,
  ): Promise<IRNode[]> {
    const { x, y, run, color, thickness } = rule.getProps();
    // Its own position is relative to `scope.origin`; the IR wants page coordinates.
    const left = scope.origin.x + x;
    const top = scope.origin.y + y;
    return [
      {
        type: "line",
        x1: left + run.x1,
        y1: top + run.y1,
        x2: left + run.x2,
        y2: top + run.y2,
        stroke: color,
        strokeWidth: thickness,
      },
    ];
  }
}

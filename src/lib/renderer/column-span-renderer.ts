import { ColumnSpanElement } from "../elements/layout/column-span-element.ts";
import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { IRNode } from "../ir/display-list.ts";
import { RendererRegistry, type RenderScope } from "../utils/renderer-registry.ts";

/** A `ColumnSpan` that reaches this pass sat outside a SplitView's columns: drawn as its child, reported. */
export class ColumnSpanRenderer {
  static async render(
    element: ColumnSpanElement,
    objectManager: PDFObjectManager,
    scope: RenderScope,
  ): Promise<IRNode[]> {
    objectManager.diagnostics.report({
      code: "column-span-ignored",
      severity: "warning",
      message:
        "ColumnSpan had no effect: it spans the columns only as a direct child of a SplitView. " +
        "Its content is drawn where it stands.",
      about: element,
      page: element.page,
    });
    return RendererRegistry.render(element.getProps().child, objectManager, scope);
  }
}

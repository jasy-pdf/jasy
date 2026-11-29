import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { RendererRegistry, within, type RenderScope } from "../utils/renderer-registry.ts";
import { SizedBoxElement } from "../elements/layout/sized-box-element.ts";
import { IRNode } from "../ir/display-list.ts";

export class SizedBoxRenderer {
  static async render(
    sizedBox: SizedBoxElement,
    objectManager: PDFObjectManager,
    scope: RenderScope,
  ): Promise<IRNode[]> {
    const { x, y, child } = sizedBox.getProps();
    // It draws nothing; its child sits at its own top-left.
    return child ? RendererRegistry.render(child, objectManager, within(scope, { x, y })) : [];
  }
}

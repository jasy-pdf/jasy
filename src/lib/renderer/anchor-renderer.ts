import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { AnchorElement } from "../elements/layout/anchor-element.ts";
import { RendererRegistry, type RenderScope } from "../utils/renderer-registry.ts";
import { IRNode } from "../ir/display-list.ts";

export class AnchorRenderer {
  static async render(
    element: AnchorElement,
    objectManager: PDFObjectManager,
    scope: RenderScope,
  ): Promise<IRNode[]> {
    const { name, child, x: ownX, y: ownY, width, height } = element.getProps();
    // Its own position is relative to `scope.origin`; the IR wants page coordinates.
    const x = scope.origin.x + (ownX ?? 0);
    const y = scope.origin.y + (ownY ?? 0);

    const childNodes = await RendererRegistry.render(child, objectManager, scope);

    // The child draws normally; an Anchor IR node carries the name + scroll target for the page renderer
    // to register as a named destination (it produces no content-stream ops itself).
    return [...childNodes, { type: "anchor", x, y, width, height, name }];
  }
}

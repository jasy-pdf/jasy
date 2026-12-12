import { pageFormats, PageSize } from "../constants/page-sizes.ts";
import { PageElement, resolvePageContentBox } from "../elements/page-element.ts";
import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { RendererRegistry, type RenderScope } from "../utils/renderer-registry.ts";
import { Orientation } from "../common/pdf-config.ts";
import type { IRNode } from "../ir/display-list.ts";
import { PositionedRenderer } from "./positioned-renderer.ts";
import { writePage } from "../writer/page.ts";

export class PageRenderer {
  static async render(page: PageElement, objectManager: PDFObjectManager): Promise<number> {
    const { children, config, header, footer } = page.getProps();
    RendererRegistry.beginPage(objectManager); // an element may be drawn once per page
    // A page is the outermost box: its children's offsets are page coordinates. Its content box is the
    // frame a `Positioned` with no `relative` ancestor was placed against.
    const scope: RenderScope = {
      origin: { x: 0, y: 0 },
      frame: resolvePageContentBox(config!).origin, // config is resolved by layout
    };

    // Header (top band) and footer (bottom band) sit around the body and repeat on every
    // physical page; they are placed by `PageElement.calculateLayout` / the page driver.
    const renderables = [...(header ? [header] : []), ...children, ...(footer ? [footer] : [])];

    // Page geometry (the MediaBox; the writer flips the display list against its height). config is
    // fully resolved by the layout pass; fall back to the document default rather than asserting.
    let [width, height] = config?.customSize ?? pageFormats[config?.pageSize ?? PageSize.A4];
    if (config?.orientation === Orientation.landscape) {
      [width, height] = [height, width];
    }

    // The whole page as one display list (top-left coordinates); the page is the outermost stacking
    // context, so header, body and footer share one paint order.
    const nodes: IRNode[] = await PositionedRenderer.paintStacked(
      renderables,
      objectManager,
      scope,
    );
    return writePage(nodes, width, height, objectManager);
  }
}

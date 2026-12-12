import { PDFDocumentElement } from "../elements/pdf-document-element.ts";
import { PDFDocumentRenderer } from "./pdf-document-renderer.ts";
import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { prepareLayout } from "../load/prepare.ts";
import type { LayoutContext } from "../elements/pdf-element.ts";
import { DEFAULT_TEXT_STYLE, mergeTextStyle } from "../text/text-style.ts";
import { registerRenderers } from "./register-renderers.ts";
import { writeDocument } from "../writer/document.ts";

export class PDFRenderer {
  static async render(
    document: PDFDocumentElement,
    objectManager: PDFObjectManager,
  ): Promise<string> {
    registerRenderers();

    await prepareLayout(document, objectManager);
    const ctx: LayoutContext = {
      ...layoutContext(document, objectManager),
      onOverflow: objectManager.getOverflowPolicy(),
      diagnostics: objectManager.diagnostics,
    };

    // Paginate, then lay out and render page by page (the driver does both; nothing is laid out before).
    await PDFDocumentRenderer.render(document, objectManager, ctx);
    return writeDocument(objectManager);
  }
}

/**
 * The context a document is laid out in: its metrics, the default page config (each `PageElement`
 * overrides it for its own subtree) and the text style its elements inherit. Rendering and `measure`
 * both start from it, so a size measured is the size drawn.
 */
export function layoutContext(
  document: PDFDocumentElement,
  objectManager: PDFObjectManager,
): LayoutContext {
  return {
    metrics: objectManager,
    pageConfig: objectManager.getPDFConfig(),
    textStyle: mergeTextStyle(DEFAULT_TEXT_STYLE, document.getDefaultTextStyle()),
  };
}

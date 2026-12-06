import { comparePdfText } from "../text/pdf-text-string.ts";
import { PDFDocumentElement } from "../elements/pdf-document-element.ts";
import { PDFDocumentRenderer } from "./pdf-document-renderer.ts";
import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { RendererRegistry } from "../utils/renderer-registry.ts";
import {
  DefaultTextStyleElement,
  ExpandedElement,
  ImageElement,
  LineElement,
  CanvasElement,
  PaddingElement,
  SvgElement,
  TextElement,
} from "../elements/index.ts";
import { TextRenderer } from "./text-renderer.ts";
import { ContainerElement } from "../elements/container-element.ts";
import { RectangleElement } from "../elements/rectangle-element.ts";
import { RowElement } from "../elements/row-element.ts";
import { ContainerRenderer } from "./container-renderer.ts";
import { RectangleRenderer } from "./rectangle-renderer.ts";
import { RowRenderer } from "./row-renderer.ts";
import { ExpandedRenderer } from "./expanded-renderer.ts";
import { PaddingRenderer } from "./padding-renderer.ts";
import { SizedBoxRenderer } from "./sized-box-renderer.ts";
import { SizedBoxElement } from "../elements/layout/sized-box-element.ts";
import { DefaultTextStyleRenderer } from "./default-text-style-renderer.ts";
import { ImageRenderer } from "./image-renderer.ts";
import { LineRenderer } from "./line-renderer.ts";
import { RuleRenderer } from "./rule-renderer.ts";
import { RuleElement } from "../elements/rule-element.ts";
import { SvgRenderer } from "./svg-renderer.ts";
import { CanvasRenderer } from "./canvas-renderer.ts";
import { RepeatingHeaderElement } from "../elements/layout/repeating-header-element.ts";
import { RepeatingHeaderRenderer } from "./repeating-header-renderer.ts";
import { DeferredElement } from "../elements/layout/deferred-element.ts";
import { DeferredRenderer } from "./deferred-renderer.ts";
import { PositionedElement } from "../elements/layout/positioned-element.ts";
import { PositionedRenderer } from "./positioned-renderer.ts";
import { StructGroup } from "../elements/layout/struct-group.ts";
import { StructGroupRenderer } from "./struct-group-renderer.ts";
import { LinkElement } from "../elements/layout/link-element.ts";
import { LinkRenderer } from "./link-renderer.ts";
import { BookmarkElement } from "../elements/layout/bookmark-element.ts";
import { BookmarkRenderer } from "./bookmark-renderer.ts";
import { AnchorElement } from "../elements/layout/anchor-element.ts";
import { PageBreakElement } from "../elements/layout/page-break-element.ts";
import { AnchorRenderer } from "./anchor-renderer.ts";
import { PageBreakRenderer } from "./page-break-renderer.ts";
import { KeepTogetherElement } from "../elements/layout/keep-together-element.ts";
import { KeepTogetherRenderer } from "./keep-together-renderer.ts";
import { TextFieldElement } from "../elements/forms/text-field-element.ts";
import { CheckboxElement } from "../elements/forms/checkbox-element.ts";
import { RadioElement } from "../elements/forms/radio-element.ts";
import { ChoiceElement } from "../elements/forms/choice-element.ts";
import { PushButtonElement } from "../elements/forms/push-button-element.ts";
import { SignatureFieldElement } from "../elements/forms/signature-element.ts";
import { FormFieldRenderer } from "./form-field-renderer.ts";
import { PageBuilderElement } from "../elements/layout/page-builder-element.ts";
import { PageBuilderRenderer } from "./page-builder-renderer.ts";
import { FlowElement, FlowPieceElement } from "../elements/layout/flow-element.ts";
import { RegionElement } from "../elements/layout/region-element.ts";
import { FlowPieceRenderer, FlowRenderer, RegionRenderer } from "./flow-renderer.ts";
import { ColumnBreakElement } from "../elements/layout/column-break-element.ts";
import { ColumnBreakRenderer } from "./column-break-renderer.ts";
import { ColumnSpanElement } from "../elements/layout/column-span-element.ts";
import { ColumnSpanRenderer } from "./column-span-renderer.ts";
import { RotatedElement } from "../elements/layout/rotated-element.ts";
import { RotatedBoxElement } from "../elements/layout/rotated-box-element.ts";
import { RotatedRenderer } from "./rotated-renderer.ts";
import { collectImageElements } from "../layout/collect-images.ts";
import { preloadStandardFonts } from "../utils/afm-parser.ts";
import type { LayoutContext, PDFElement } from "../elements/pdf-element.ts";
import { DEFAULT_TEXT_STYLE, mergeTextStyle } from "../text/text-style.ts";

export class PDFRenderer {
  static async render(
    document: PDFDocumentElement,
    objectManager: PDFObjectManager,
  ): Promise<string> {
    // Register all Renderer
    RendererRegistry.register(TextElement, TextRenderer.render);
    RendererRegistry.register(ContainerElement, ContainerRenderer.render);
    RendererRegistry.register(RowElement, RowRenderer.render);
    RendererRegistry.register(RectangleElement, RectangleRenderer.render);
    RendererRegistry.register(ExpandedElement, ExpandedRenderer.render);
    RendererRegistry.register(PaddingElement, PaddingRenderer.render);
    RendererRegistry.register(SizedBoxElement, SizedBoxRenderer.render);
    RendererRegistry.register(PageBreakElement, PageBreakRenderer.render);
    RendererRegistry.register(KeepTogetherElement, KeepTogetherRenderer.render);
    RendererRegistry.register(TextFieldElement, FormFieldRenderer.render);
    RendererRegistry.register(CheckboxElement, FormFieldRenderer.render);
    RendererRegistry.register(RadioElement, FormFieldRenderer.render);
    RendererRegistry.register(ChoiceElement, FormFieldRenderer.render);
    RendererRegistry.register(PushButtonElement, FormFieldRenderer.render);
    RendererRegistry.register(SignatureFieldElement, FormFieldRenderer.render);
    RendererRegistry.register(DefaultTextStyleElement, DefaultTextStyleRenderer.render);
    RendererRegistry.register(ImageElement, ImageRenderer.render);
    RendererRegistry.register(LineElement, LineRenderer.render);
    RendererRegistry.register(RuleElement, RuleRenderer.render);
    RendererRegistry.register(SvgElement, SvgRenderer.render);
    RendererRegistry.register(CanvasElement, CanvasRenderer.render);
    RendererRegistry.register(RepeatingHeaderElement, RepeatingHeaderRenderer.render);
    RendererRegistry.register(DeferredElement, DeferredRenderer.render);
    RendererRegistry.register(PositionedElement, PositionedRenderer.render);
    RendererRegistry.register(StructGroup, StructGroupRenderer.render);
    RendererRegistry.register(LinkElement, LinkRenderer.render);
    RendererRegistry.register(BookmarkElement, BookmarkRenderer.render);
    RendererRegistry.register(AnchorElement, AnchorRenderer.render);
    RendererRegistry.register(PageBuilderElement, PageBuilderRenderer.render);
    RendererRegistry.register(FlowElement, FlowRenderer.render);
    RendererRegistry.register(FlowPieceElement, FlowPieceRenderer.render);
    RendererRegistry.register(RegionElement, RegionRenderer.render);
    RendererRegistry.register(ColumnBreakElement, ColumnBreakRenderer.render);
    RendererRegistry.register(ColumnSpanElement, ColumnSpanRenderer.render);
    RendererRegistry.register(RotatedElement, RotatedRenderer.render);
    RendererRegistry.register(RotatedBoxElement, RotatedRenderer.render);

    let pdfContent = "";

    await prepareLayout(document);
    const ctx: LayoutContext = {
      ...layoutContext(document, objectManager),
      onOverflow: objectManager.getOverflowPolicy(),
      diagnostics: objectManager.diagnostics,
    };

    // Paginate, then lay out and render page by page (the driver does both; nothing is laid out before).
    await PDFDocumentRenderer.render(document, objectManager, ctx);

    // Add the catalog. XMP metadata (/Metadata) and embedded files (/AF + /Names/EmbeddedFiles)
    // are added only when present; with neither, the catalog is byte-identical to before.
    const catalogParts = [`/Type /Catalog /Pages ${objectManager.getParentObjectNumber()} 0 R`];

    const xmp = objectManager.getXmpMetadata();
    if (xmp) {
      const metadataObject = objectManager.addObject(
        `<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>\nstream\n${xmp}\nendstream`,
      );
      catalogParts.push(`/Metadata ${metadataObject} 0 R`);
    }

    const outputIntent = objectManager.getOutputIntent();
    if (outputIntent) {
      catalogParts.push(`/OutputIntents [${outputIntent} 0 R]`);
    }

    // The catalog has exactly one /Names dict; embedded files and named destinations are two entries in
    // it, so collect both and emit the /Names once (below).
    const namesParts: string[] = [];

    const attachments = objectManager.getAttachments();
    if (attachments.length > 0) {
      // The name-tree key is a text string like the /Filespec's /F and /UF, so it goes through the same
      // choke point - encoded and, in an encrypted file, enciphered. A name tree is SORTED by its keys
      // (a reader may search it), so the keys are ordered by their bytes first.
      const names = [...attachments]
        .sort((a, b) => comparePdfText(a.name, b.name))
        .map((a) => `${objectManager.pdfString(a.name)} ${a.filespec} 0 R`)
        .join(" ");
      const af = attachments.map((a) => `${a.filespec} 0 R`).join(" ");
      catalogParts.push(`/AF [${af}]`);
      namesParts.push(`/EmbeddedFiles << /Names [${names}] >>`);
    }

    // Accessible tagging: finalize the structure tree (emits StructTreeRoot + StructElems + ParentTree) and
    // fold /MarkInfo + /StructTreeRoot + /Lang into the catalog. Returns "" (no-op) when tagging is off.
    const structCatalog = objectManager.struct.finalize(objectManager);
    if (structCatalog) {
      catalogParts.push(structCatalog);
      // PDF/UA requires the viewer to show the document title (not the file name).
      catalogParts.push("/ViewerPreferences << /DisplayDocTitle true >>");
    }

    // Document outline (bookmarks): emit the /Outlines tree collected during page rendering. Returns
    // "" (no-op) when no Bookmark was placed, so a plain document's catalog is unchanged.
    const outlineCatalog = objectManager.outline.finalize(objectManager);
    if (outlineCatalog) catalogParts.push(outlineCatalog);

    // Interactive form fields: emit the catalog /AcroForm dict collected as pages rendered. Returns ""
    // (no-op) when no field was placed, so a plain document's catalog is unchanged.
    const acroformCatalog = objectManager.acroform.finalize(objectManager);
    if (acroformCatalog) catalogParts.push(acroformCatalog);

    // Named destinations (internal-link targets): a /Dests entry in the shared /Names dict.
    const destsNames = objectManager.dests.finalize(objectManager);
    if (destsNames) namesParts.push(destsNames);

    // Emit the single /Names dict if either embedded files or destinations contributed to it.
    if (namesParts.length > 0) catalogParts.push(`/Names << ${namesParts.join(" ")} >>`);

    const catalogObject = `<< ${catalogParts.join(" ")} >>`;
    objectManager.addObject(catalogObject);

    // Now that the render pass has revealed which glyphs each embedded font uses, fill the reserved
    // font objects with the subset font program (must happen before the objects are serialized).
    objectManager.finalizeCustomFonts();

    // Encrypt every registered stream + add the /Encrypt object (no-op unless a security handler was set).
    await objectManager.finalizeEncryption();

    // Header: version line + the PDF/A binary marker (the object manager owns it so its length matches
    // the xref offset calculation). Written last: rendering may have raised the version a feature needs.
    pdfContent += objectManager.getHeader();
    // Add rendered objects
    pdfContent += objectManager.getRenderedObjects();

    // Add XRef table and trailer
    const startxref = pdfContent.length;
    pdfContent += objectManager.getXRefTable();
    pdfContent += objectManager.getTrailerAndXRef(startxref);

    return pdfContent;
  }
}

/**
 * What layout needs loaded before it starts, since it runs synchronously: the standard font metrics,
 * and every image's intrinsic pixel size (so a width-only image gets a proportional height).
 * `resolveIntrinsicSize` is idempotent, so the renderer reuses what was resolved.
 */
export async function prepareLayout(root: PDFElement): Promise<void> {
  await preloadStandardFonts();
  const images = collectImageElements(root);
  if (images.length > 0) await Promise.all(images.map((img) => img.resolveIntrinsicSize()));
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

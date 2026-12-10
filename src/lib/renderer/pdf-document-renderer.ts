import { PDFDocumentElement } from "../elements/pdf-document-element.ts";
import {
  layoutPageBands,
  pageFrame,
  PageElement,
  PDFPageConfig,
  resolvePageSize,
} from "../elements/page-element.ts";
import { LayoutContext, PDFElement } from "../elements/pdf-element.ts";
import { BoxConstraints } from "../layout/box-constraints.ts";
import { isFragmentable, reportClipped, reportOverflow } from "../layout/fragmentation.ts";
import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { resourcesOf } from "../load/resources.ts";
import { PageRenderer } from "./page-renderer.ts";

/**
 * One physical PDF page, decided during pagination and rendered afterwards. `whole` = the logical page
 * fits as-is; `fragment` = one slice of an overflowing page, placed on a fresh page of the same geometry.
 * Both are laid out again in pass B, which is what lets a `PageBuilder` see its final page number.
 */
type PhysicalPage =
  | { kind: "whole"; page: PageElement }
  | {
      kind: "fragment";
      config: PDFPageConfig;
      content: PDFElement;
      header: PDFElement | undefined;
      footer: PDFElement | undefined;
      /** The body band the content was paginated into. */
      band: number;
    };

export class PDFDocumentRenderer {
  static async render(
    document: PDFDocumentElement,
    objectManager: PDFObjectManager,
    ctx: LayoutContext,
  ): Promise<number> {
    // Add the pages object first... we need its object number (resources). The count is
    // a placeholder; it is replaced below with the real (post-pagination) page count.
    const pagesObject = `<< /Type /Pages /Kids [] /Count ${document.getProps().children.length} >>`;
    const pagesObjectNumber = objectManager.addObject(pagesObject);

    // Now set the given object number all its childs
    objectManager.setParentObjectNumber(pagesObjectNumber);

    // Pass A - paginate the whole document WITHOUT drawing anything. Fragmentation is synchronous and
    // pure (`{ fitted, remainder }`), so the full list of physical pages can be settled up front. Only
    // then is the total page count known, which is what page numbers in a header/footer need.
    const { physicalPages, section } = await withLoaded(objectManager, () =>
      PDFDocumentRenderer.paginate(document, ctx),
    );

    // Pass B - draw them, in order, so the emitted page objects keep their previous numbering. Each page
    // is laid out again with its own PageInfo, which is how a `PageBuilder` anywhere in the tree (header,
    // footer or body) learns its final page number and the now-known document total.
    const pageNumbers: number[] = [];
    for (const [index, physical] of physicalPages.entries()) {
      const pageInfo = {
        pageNumber: index + 1,
        pageCount: physicalPages.length,
        subPageNumber: section[index].number,
        subPageTotalPages: section[index].total,
        pageSize: resolvePageSize(PDFDocumentRenderer.configOf(physical, ctx)),
      };
      const pageCtx = { ...ctx, pageInfo };
      const page = await withLoaded(objectManager, () =>
        PDFDocumentRenderer.layoutPhysicalPage(physical, pageCtx),
      );
      pageNumbers.push(await PageRenderer.render(page, objectManager));
    }

    // We must update the pages object with the real physical page numbers and count.
    const updatedPagesObject = `<< /Type /Pages /Kids [${pageNumbers
      .map((num) => `${num} 0 R`)
      .join(" ")}] /Count ${pageNumbers.length} >>`;

    // Now we must replace it in the object manager
    objectManager.replaceObject(pagesObjectNumber, updatedPagesObject);

    return pagesObjectNumber;
  }

  /** Splits every logical page into the physical pages it will occupy, and where each sits in its run. */
  private static paginate(
    document: PDFDocumentElement,
    ctx: LayoutContext,
  ): { physicalPages: PhysicalPage[]; section: { number: number; total: number }[] } {
    const physicalPages: PhysicalPage[] = [];
    // Where each sheet sits WITHIN the logical page it came from. Pass A already knows: one logical
    // `Page` element produces one run of sheets, so the run's length is that section's total.
    const section: { number: number; total: number }[] = [];
    for (const page of document.getProps().children) {
      const sheets = PDFDocumentRenderer.paginateLogicalPage(page, ctx, physicalPages.length + 1);
      sheets.forEach((_, i) => section.push({ number: i + 1, total: sheets.length }));
      physicalPages.push(...sheets);
    }
    return { physicalPages, section };
  }

  /** The page geometry a physical page will use: resolved, never read back from an earlier layout. */
  private static configOf(physical: PhysicalPage, ctx: LayoutContext): PDFPageConfig {
    return physical.kind === "whole"
      ? physical.page.resolveConfig(ctx.pageConfig)
      : physical.config;
  }

  /**
   * Splits one logical page into the physical pages it will occupy, without rendering.
   *
   * Only the common shape auto-paginates - a page whose single child is a fragmentation context
   * (a Container). Anything else stays a single page on the unchanged path, so non-overflowing
   * documents keep producing byte-identical output.
   */
  private static paginateLogicalPage(
    page: PageElement,
    ctx: LayoutContext,
    firstPage: number,
  ): PhysicalPage[] {
    const { children, header, footer } = page.getProps();
    // Resolved here, not read back from an earlier layout pass that happened to merge it.
    const config = page.resolveConfig(ctx.pageConfig);

    if (children.length !== 1 || !isFragmentable(children[0])) {
      return [{ kind: "whole", page }];
    }

    // The frame is a throwaway: this pass only wants the band HEIGHTS, and an out-of-flow child
    // contributes none. It exists because a `Positioned` in a band demands one; pass 2 builds the
    // real frame (in `PageElement`) and drains it.
    // pageCtx, not the document ctx: a descendant that reads `pageConfig` while being measured (a
    // `PageBuilder` sizing its provisional build) must see THIS page's geometry, not the document default.
    const pageCtx: LayoutContext = {
      metrics: ctx.metrics,
      pageConfig: config,
      textStyle: ctx.textStyle,
      onOverflow: ctx.onOverflow,
      diagnostics: ctx.diagnostics,
      frame: pageFrame(config),
    };

    const pages: PhysicalPage[] = [];
    let region: PDFElement | null = children[0];
    let isFirstRegion = true;

    while (region) {
      // Header/footer repeat on every sheet, and the body flows into the band between them - built
      // for THIS sheet, with its real number: a header that is taller on page 3 leaves page 3 less
      // room. Only the page count is not known yet; the provisional one is "this is the last page".
      const sheet = firstPage + pages.length;
      pageCtx.paginatingPage = sheet;
      pageCtx.pageInfo = {
        pageNumber: sheet,
        pageCount: sheet,
        subPageNumber: pages.length + 1,
        subPageTotalPages: pages.length + 1,
        pageSize: resolvePageSize(config),
      };
      const { bodyWidth: width, bodyHeight: height } = layoutPageBands(
        config,
        header,
        footer,
        pageCtx,
      );
      // A `keepTogether` group compares its height against a FULL fresh page (this band).
      pageCtx.pageBodyHeight = height;

      if (!isFragmentable(region)) {
        // A non-fragmentable remainder is placed whole on its own page.
        pages.push({ kind: "fragment", config, content: region, header, footer, band: height });
        break;
      }

      const { fitted, remainder, forceBreak } = region.fragment(height, width, pageCtx);

      // Everything fits on one page: keep the ORIGINAL page so output is unchanged. Measuring inside
      // fragment() left its children at the measuring origin; pass B lays the page out again, which
      // restores their real positions (layout is deterministic). A consumed trailing `PageBreak`
      // (forceBreak with no remainder) is the exception: render the packed `fitted` instead, which no
      // longer holds the break marker, so the original with the break does not leak into the render pass.
      // So is a region that came back as a sized piece (a Flow): it is drawn as it was paginated.
      if (isFirstRegion && remainder === null && !forceBreak && fitted === region) {
        pages.push({ kind: "whole", page });
        break;
      }

      // TERMINATION GUARANTEE. Every page here has a whole fresh body band, so `fitted === null` means
      // nothing fit even on a whole page - the region did not get smaller. Advancing to the
      // (identical) remainder would loop forever. So we stop: place the region whole (clipped to the
      // page) and surface it per the overflow policy. A step that shrinks nothing ends the loop, for
      // ANY region - an oversized unbreakable block, a future keep-together group, or an engine bug.
      if (fitted === null) {
        // Measure the region's true height for the message (rare path, so the extra pass is free);
        // pass B lays it out again, so this mutation does not leak.
        const needed = region.measure(BoxConstraints.loose(width, Infinity), pageCtx).height;
        reportOverflow(region, needed, height, pageCtx);
        pages.push({ kind: "fragment", config, content: region, header, footer, band: height });
        break;
      }

      pages.push({ kind: "fragment", config, content: fitted, header, footer, band: height });
      region = remainder;
      isFirstRegion = false;
    }

    return pages;
  }

  /**
   * Lays out one physical page. A fragment gets a fresh `PageElement` of the same geometry; the
   * header/footer are attached to every physical page so they repeat, and `PageElement` re-places them
   * and the body in the band between.
   */
  private static layoutPhysicalPage(physical: PhysicalPage, ctx: LayoutContext): PageElement {
    const page =
      physical.kind === "whole"
        ? physical.page
        : new PageElement({
            config: physical.config,
            header: physical.header,
            footer: physical.footer,
            children: [physical.content],
          });
    page.calculateLayout(new BoxConstraints(), { x: 0, y: 0 }, ctx);
    if (physical.kind === "fragment") reportBandShrink(page, physical, ctx);
    return page;
  }
}

/**
 * Runs a layout pass. What it noted and the Load layer has not loaded yet (an image a builder created,
 * an emoji image) is loaded afterwards; when a size waited for it, the pass runs once more with it in.
 * The first run measured without it, so what it reported - or threw, an overflow under `"error"` - is
 * dropped. Never more than one repeat: what the second run notes is loaded for the drawing alone.
 */
async function withLoaded<T>(objectManager: PDFObjectManager, pass: () => T): Promise<T> {
  const { diagnostics } = objectManager;
  const resources = resourcesOf(objectManager);
  diagnostics.hold();
  let result: { value: T } | { error: unknown };
  try {
    result = { value: pass() };
  } catch (error) {
    result = { error };
  }
  const repeat = resources.noted.changesSize;
  diagnostics.release(!repeat);
  if (!repeat && "error" in result) throw result.error;
  await resources.loadNoted();
  if (repeat) {
    const value = pass();
    await resources.loadNoted();
    return value;
  }
  return (result as { value: T }).value;
}

/**
 * A header or footer that reads the page COUNT is sized against a provisional one while paginating;
 * built with the real count it can come out taller and leave the body less room than it was
 * paginated for. What then runs past the band is cut off - reported, never in silence.
 */
function reportBandShrink(
  page: PageElement,
  physical: Extract<PhysicalPage, { kind: "fragment" }>,
  ctx: LayoutContext,
): void {
  const band = page.bodyBand();
  const shrunk = physical.band - band.height;
  if (shrunk <= 1e-6) return;
  const needs = physical.content.measure(BoxConstraints.loose(band.width, Infinity), ctx).height;
  if (needs <= band.height + 1e-6) return;
  reportClipped(
    physical.header ?? physical.footer ?? physical.content,
    `the header or footer is ${Math.round(shrunk)}pt taller than when the body was paginated (it ` +
      `depends on the page count), so ${Math.round(needs - band.height)}pt of the body is cut off - ` +
      `keep a header or footer that reads pageCount the same height on every page.`,
    ctx,
  );
}

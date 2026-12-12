import { BoxConstraints, Offset, Size } from "../../layout/box-constraints.ts";
import { LayoutContext, PageInfo, PDFElement } from "../pdf-element.ts";
import { resolvePageSize } from "../page-element.ts";

/**
 * Builds its subtree from the page it lands on, so a header, a footer or plain body content can show
 * `pageNumber` / `pageCount`. The closure runs on EVERY layout, because the numbers differ between the
 * two driver passes: pagination knows each page's number, and the count once it has been paginated with
 * it (the driver repeats pagination when the count is read); the render pass builds with the final ones.
 */
export class PageBuilderElement extends PDFElement {
  static override readonly displayName: string = "PageBuilder";
  private composed?: PDFElement;
  private readonly build: (info: PageInfo) => PDFElement;

  constructor({ build }: { build: (info: PageInfo) => PDFElement }) {
    super();
    this.build = build;
  }

  /** The page info it is laid out with; "1 of 1" when laid out outside a document (`measure`). */
  private infoFrom(ctx: LayoutContext): PageInfo {
    return (
      ctx.pageInfo ?? {
        pageNumber: 1,
        pageCount: 1,
        subPageNumber: 1,
        subPageTotalPages: 1,
        pageSize: resolvePageSize(ctx.pageConfig),
      }
    );
  }

  calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    this.composed = this.build(this.infoFrom(ctx));
    return this.composed.calculateLayout(constraints, offset, ctx);
  }

  /** It is built from the page it lands on. */
  override dependsOnPage(): boolean {
    return true;
  }

  /** Builds a throwaway subtree to size it; only a real layout keeps what it built. */
  protected override computeSize(constraints: BoxConstraints, ctx: LayoutContext): Size {
    return this.build(this.infoFrom(ctx)).measure(constraints, ctx);
  }

  // Named `composed` (not `child`) like DeferredElement: the image walk before layout keys on `child`,
  // and this subtree does not exist yet when it runs. What an Image built here needs loaded, its layout
  // notes, and the driver loads it and lays the page out again (`Resources`).
  override layoutChildren(): readonly PDFElement[] {
    return this.composed ? [this.composed] : [];
  }

  override getProps() {
    return { composed: this.composed };
  }
}

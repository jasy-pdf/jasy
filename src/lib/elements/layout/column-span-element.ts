import { BoxConstraints, Offset, Size } from "../../layout/box-constraints.ts";
import { pageOf } from "../../common/diagnostics.ts";
import { LayoutContext, PDFElement } from "../pdf-element.ts";
import { ProxyElement } from "./proxy-element.ts";

/**
 * Content that runs across all columns of a `SplitView` (CSS `column-span: all`). The SplitView takes
 * its child out of the columns; the wrapper itself never reaches a layout there. Laid out anywhere
 * else, it is its child, and the render pass reports that it spanned nothing.
 */
export class ColumnSpanElement extends ProxyElement {
  static override readonly displayName: string = "ColumnSpan";
  /** The page it was last laid out on - only so an ineffective span can name it. */
  page?: number;

  constructor({ child }: { child: PDFElement }) {
    super(child);
  }

  /** What it spans: the SplitView places this across its columns. */
  get spanned(): PDFElement {
    return this.child;
  }

  override calculateLayout(constraints: BoxConstraints, offset: Offset, ctx: LayoutContext): Size {
    this.page = pageOf(ctx);
    return super.calculateLayout(constraints, offset, ctx);
  }

  // Reported once: the pieces after the first go on bare.
  protected override rewrap(child: PDFElement, continued: boolean): PDFElement {
    return continued ? child : new ColumnSpanElement({ child }).asPieceOf(this);
  }

  override getProps() {
    return { child: this.child };
  }
}

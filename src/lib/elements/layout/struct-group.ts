import { PDFElement } from "../pdf-element.ts";
import { ProxyElement } from "./proxy-element.ts";

const TABLE_PARTS: Record<string, string> = {
  Table: "Table",
  TR: "TableRow",
  TH: "TableCell",
  TD: "TableCell",
};

/**
 * A layout-transparent wrapper (a `ProxyElement`) that assigns an accessibility structure role
 * (Table / TR / TH / TD / …) to its single child; only its renderer opens a structure element and nests
 * the child's tags underneath.
 *
 * Split across pages, the pieces share this group's `structId`, so it stays ONE logical structure
 * element (a table broken over pages is a single <Table>, exactly as Acrobat produces).
 */
export class StructGroup extends ProxyElement {
  /** Its roles come from a `Table`; a message names the part an author wrote. */
  override displayName(): string {
    return TABLE_PARTS[this.role] ?? "StructGroup";
  }

  private role: string;

  constructor({ role, child }: { role: string; child: PDFElement }) {
    super(child);
    this.role = role;
  }

  protected override rewrap(child: PDFElement): PDFElement {
    return new StructGroup({ role: this.role, child });
  }

  override getProps() {
    return { role: this.role, child: this.child };
  }
}

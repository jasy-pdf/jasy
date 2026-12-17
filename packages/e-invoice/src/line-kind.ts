import type { InvoiceLine } from "./invoice.ts";

// Factur-X Extended nests lines (BT-X-304) and says what each one is (BT-X-8): a DETAIL is billed, a
// GROUP states the sum of the lines below it, an INFORMATION is neither. A line without a kind is a
// DETAIL - that is all EN 16931 knows. Counting a group as well as what it holds bills it twice, so
// every total, the VAT breakdown, the writer and the paper ask here.

/** The line ids as written: a line without one is numbered by its position. */
export const lineIds = (lines: readonly InvoiceLine[]): string[] =>
  lines.map((line, i) => line.id ?? String(i + 1));

export interface LineTree {
  /** BT-X-8 per line: as stated, else GROUP for a line others belong to, DETAIL for a sub line. */
  kinds: (string | undefined)[];
  /** The indices of the lines directly below each line. */
  children: number[][];
  /** How deep each line sits: 0 for a line of the invoice, 1 for one in a group, ... */
  depths: number[];
}

export function lineTree(lines: readonly InvoiceLine[]): LineTree {
  const ids = lineIds(lines);
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.has(id) || index.set(id, i));
  const parents = lines.map((line) =>
    line.parentId === undefined ? undefined : index.get(line.parentId),
  );
  const children = lines.map((): number[] => []);
  parents.forEach((parent, i) => parent === undefined || children[parent]!.push(i));
  const kinds = lines.map(
    (line, i) =>
      line.statusReasonCode ??
      (children[i]!.length ? "GROUP" : line.parentId !== undefined ? "DETAIL" : undefined),
  );
  const depths = lines.map((_, i) => {
    let depth = 0;
    for (let p = parents[i]; p !== undefined && depth < lines.length; p = parents[p]) depth++;
    return depth;
  });
  return { kinds, children, depths };
}

/** A line that is, through its groups, inside itself - said with the ids around the circle. */
export function parentCycle(lines: readonly InvoiceLine[]): string | undefined {
  const ids = lineIds(lines);
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.has(id) || index.set(id, i));
  for (let i = 0; i < lines.length; i++) {
    const path = [i];
    for (let p = index.get(lines[i]!.parentId ?? ""); p !== undefined; ) {
      path.push(p);
      if (p === i) {
        return `lines[${i}] is inside its own group: ${path.map((k) => `"${ids[k]}"`).join(" -> ")} (parentId).`;
      }
      if (path.length > lines.length) break;
      p = index.get(lines[p]!.parentId ?? "");
    }
  }
  return undefined;
}

/** Whether a line of that kind is billed: counted in the line total and the VAT breakdown. */
export const billed = (kind: string | undefined): boolean =>
  kind === undefined || kind === "DETAIL";

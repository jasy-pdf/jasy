import { describe, it, expect } from "vitest";
import { keptEntries } from "../../../src/lib/edit/field-font.ts";
import type { PdfObject } from "../../../src/lib/edit/objects.ts";

describe("keptEntries - a rewritten ToUnicode keeps its dictionary", () => {
  const name = (n: string) => ({ kind: "name", name: n }) as const;

  it("keeps /UseCMap and the like, drops what described the old encoding", () => {
    const kept = keptEntries(
      new Map<string, PdfObject>([
        ["Length", 120],
        ["Filter", name("FlateDecode")],
        ["Type", name("CMap")],
        ["UseCMap", name("Identity-H")],
      ]),
    );
    expect(kept).toBe("/Type /CMap /UseCMap /Identity-H ");
  });

  it("leaves the stream alone when an entry holds a string", () => {
    const info = {
      kind: "dict",
      map: new Map([["Registry", { kind: "string", bytes: new Uint8Array([65]) }]]),
    };
    expect(keptEntries(new Map<string, PdfObject>([["CIDSystemInfo", info as PdfObject]]))).toBe(
      undefined,
    );
  });
});

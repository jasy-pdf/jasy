import { describe, it, expect } from "vitest";
import { Spacer, Expanded, Column } from "../../../src/lib/api/layout.ts";
import { Divider } from "../../../src/lib/api/content.ts";
import { Text } from "../../../src/lib/api/text.ts";
import { Document, Page, renderPdf } from "../../../src/lib/api/structure.ts";
import { ExpandedElement } from "../../../src/lib/elements/layout/expanded-element.ts";
import type { Line } from "../../../src/lib/ir/display-list.ts";
import { drawnNodes } from "../support/drawn.ts";

describe("Spacer", () => {
  it("is a flex ExpandedElement, default flex 1", () => {
    const s = Spacer();
    expect(s).toBeInstanceOf(ExpandedElement);
    expect(s.getFlex()).toBe(1);
  });

  it("takes a flex weight", () => {
    expect(Spacer(3).getFlex()).toBe(3);
  });
});

describe("Expanded", () => {
  it("wraps a child, child-only form, default flex 1", () => {
    const e = Expanded(Text("a"));
    expect(e).toBeInstanceOf(ExpandedElement);
    expect(e.getFlex()).toBe(1);
    expect(e.getProps().child).toBeDefined();
  });

  it("takes a flex option in the opts form", () => {
    const e = Expanded({ flex: 2 }, Text("a"));
    expect(e.getFlex()).toBe(2);
  });
});

describe("Divider", () => {
  const drawn = async (divider: ReturnType<typeof Divider>) => {
    const nodes = (
      await drawnNodes(() =>
        renderPdf(Document([Page({ margin: 40 }, [Column([Text("a"), divider, Text("b")])])])),
      )
    )[0]!;
    const texts = nodes.filter((n) => n.type === "text");
    return { line: nodes.find((n): n is Line => n.type === "line")!, texts };
  };

  it("spans the width, centered in 6 above and below", async () => {
    const { line, texts } = await drawn(Divider());
    expect(line).toMatchObject({ x1: 40, x2: 555.28, strokeWidth: 1 });
    expect(line.y1).toBe(line.y2);
    const gap = (t: { y: number }[]) => t[1]!.y - t[0]!.y;
    const without = (
      await drawnNodes(() =>
        renderPdf(Document([Page({ margin: 40 }, [Column([Text("a"), Text("b")])])])),
      )
    )[0]!.filter((n) => n.type === "text");
    expect(gap(texts) - gap(without)).toBeCloseTo(12, 9); // the margin, the line takes none
  });

  it("maps color / thickness / margin", async () => {
    const { line } = await drawn(Divider({ color: "steelblue", thickness: 2, margin: 10 }));
    expect(line.stroke.toArray()).toEqual([70, 130, 180]);
    expect(line).toMatchObject({ x1: 50, x2: 545.28, strokeWidth: 2 });
  });
});

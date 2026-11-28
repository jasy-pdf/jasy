import { describe, it, expect } from "vitest";
import {
  Document,
  Page,
  Box,
  Row,
  Column,
  Link,
  Anchor,
  Bookmark,
  Rotated,
  renderPdf,
} from "../../../src/lib/api/index.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";

// A 100 x 20 box at the margin (100, 100), turned a quarter clockwise about its center (150, 110): it is
// drawn over x 140..160, y 60..160 from the top, so 681.89..781.89 in PDF space on an A4 page (841.89 high).
const page = (child: PDFElement) => Document([Page({ margin: 100 }, [child])]);
const box = () => Box({ width: 100, height: 20 }, []);
const square = () => Box({ width: 20, height: 20 }, []);
const numbers = (list: string) => list.trim().split(/\s+/).map(Number);

async function linkAnnotation(child: PDFElement) {
  const pdf = await renderPdf(page(child), { compress: false });
  const annot = pdf.match(/<< \/Type \/Annot \/Subtype \/Link [^\n]*>>/)![0];
  const rect = numbers(annot.match(/\/Rect \[([^\]]+)\]/)![1]!);
  const quad = annot.match(/\/QuadPoints \[([^\]]+)\]/)?.[1];
  return { rect, quad: quad === undefined ? undefined : numbers(quad) };
}

describe("a link inside a rotation is clickable where it is drawn", () => {
  it("covers the turned box: its bounds as /Rect, its corners as /QuadPoints", async () => {
    const { rect, quad } = await linkAnnotation(
      Rotated({ angle: 90 }, Link({ href: "https://jasy.dev" }, box())),
    );
    expect(rect).toEqual([140, 681.89, 160, 781.89]);
    // Counterclockwise from the box's own bottom-left corner (PDF 12.5.6.5).
    expect(quad).toEqual([140, 781.89, 140, 681.89, 160, 681.89, 160, 781.89]);
  });

  it("composes nested rotations the way the content is drawn", async () => {
    const twice = await linkAnnotation(
      Rotated({ angle: 45 }, Rotated({ angle: 45 }, Link({ href: "https://jasy.dev" }, box()))),
    );
    expect(twice.rect).toEqual([140, 681.89, 160, 781.89]);
    expect(twice.quad).toEqual([140, 781.89, 140, 681.89, 160, 681.89, 160, 781.89]);
  });

  it("applies the inner turn first, about its own center", async () => {
    // A 20 x 20 square turned about its own center is the same square; the outer quarter turn about
    // (150, 110) then carries it to x 140..160, y 60..80 from the top.
    const nested = await linkAnnotation(
      Rotated(
        { angle: 90 },
        Box({ width: 100, height: 20 }, [
          Row([Rotated({ angle: 90 }, Link({ href: "https://jasy.dev" }, square()))]),
        ]),
      ),
    );
    expect(nested.rect).toEqual([140, 761.89, 160, 781.89]);
  });

  it("a link after a rotation is not turned", async () => {
    const { rect, quad } = await linkAnnotation(
      Column([Rotated({ angle: 90 }, box()), Link({ href: "https://jasy.dev" }, box())]),
    );
    expect(rect).toEqual([100, 701.89, 200, 721.89]);
    expect(quad).toBeUndefined();
  });

  it("an unrotated link stays a plain /Rect", async () => {
    const { rect, quad } = await linkAnnotation(Link({ href: "https://jasy.dev" }, box()));
    expect(rect).toEqual([100, 721.89, 200, 741.89]);
    expect(quad).toBeUndefined();
  });
});

describe("a jump target inside a rotation scrolls to the top of what is drawn", () => {
  it("an Anchor", async () => {
    const pdf = await renderPdf(page(Rotated({ angle: 90 }, Anchor({ name: "a" }, box()))), {
      compress: false,
    });
    expect(pdf).toMatch(/\(a\) \[\d+ 0 R \/XYZ null 781\.89 null\]/);
  });

  it("turned half around, its top is the bottom edge it had", async () => {
    // 180 degrees about its center: the box lands on itself, and its top on 741.89 again.
    const pdf = await renderPdf(page(Rotated({ angle: 180 }, Anchor({ name: "a" }, box()))), {
      compress: false,
    });
    expect(pdf).toMatch(/\(a\) \[\d+ 0 R \/XYZ null 741\.89 null\]/);
  });

  it("a Bookmark", async () => {
    const pdf = await renderPdf(page(Rotated({ angle: 90 }, Bookmark({ title: "b" }, box()))), {
      compress: false,
    });
    expect(pdf).toMatch(/\/XYZ null 781\.89 null/);
  });
});

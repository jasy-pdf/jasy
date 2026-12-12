import { describe, it, expect } from "vitest";
import { Image } from "../../../src/lib/api/content";
import { CustomImage, BoxFit } from "../../../src/lib/elements/image-element";
import { BoxConstraints } from "../../../src/lib/layout/box-constraints";
import { LayoutContext } from "../../../src/lib/elements/pdf-element";
import { Resources } from "../../../src/lib/load/resources.ts";

// A stand-in image with a fixed intrinsic size, so aspect math is deterministic and needs no IO.
class FakeImage extends CustomImage {
  constructor(
    private w: number,
    private h: number,
  ) {
    super();
  }
  async init(): Promise<void> {}
  async getImageType(): Promise<string> {
    return "DCTDecode";
  }
  async getFileData(): Promise<string> {
    return "x";
  }
  async getImageDimensions(): Promise<{ width: number; height: number }> {
    return { width: this.w, height: this.h };
  }
}

// What a render's Load layer does before layout: the author's own image is init()-ed and its size read.
const resources = new Resources();
const ctx = { metrics: { resources } } as unknown as LayoutContext;
const load = async (img: ReturnType<typeof Image>) => {
  img.noteLoads(resources);
  await resources.loadNoted();
};
const region = BoxConstraints.loose(400, Infinity);

describe("Image relative sizing + aspect auto-height", () => {
  it("a fixed width gives a proportional height from the intrinsic ratio (400x200 -> ratio 2)", async () => {
    const img = Image(new FakeImage(400, 200), { width: 100 });
    await load(img);
    const size = img.calculateLayout(region, { x: 0, y: 0 }, ctx);
    expect(size.width).toBe(100);
    expect(size.height).toBe(50); // 100 / 2
  });

  it("a percentage width resolves against the offered width, height follows the ratio", async () => {
    const img = Image(new FakeImage(400, 200), { width: "50%" });
    await load(img);
    const size = img.calculateLayout(region, { x: 0, y: 0 }, ctx);
    expect(size.width).toBe(200); // 50% of 400
    expect(size.height).toBe(100); // 200 / 2
  });

  it("pinning the height instead derives the width from the ratio", async () => {
    const img = Image(new FakeImage(400, 200), { height: 80 });
    await load(img);
    const size = img.calculateLayout(region, { x: 0, y: 0 }, ctx);
    expect(size.height).toBe(80);
    expect(size.width).toBe(160); // 80 * 2
  });

  it("pinning exactly one axis scales the image to the box (fit: fill)", () => {
    expect(Image(new FakeImage(400, 200), { width: 100 }).getProps().fit).toBe(BoxFit.fill);
    expect(Image(new FakeImage(400, 200), { height: 80 }).getProps().fit).toBe(BoxFit.fill);
  });

  it("pinning BOTH axes scales into the box too, as `<img width height>` does", () => {
    // It used to keep `none` and draw the image at its pixel size, so a logo asked for at 48x48 could
    // span a third of the page. HTML and react-pdf both scale; so do we.
    expect(Image(new FakeImage(400, 200), { width: 100, height: 100 }).getProps().fit).toBe(
      BoxFit.fill,
    );
  });

  it("an image given NO size keeps its own size, scaled down to what it is offered, never up", async () => {
    const img = Image(new FakeImage(800, 400));
    await load(img);
    expect(img.getProps().fit).toBe(BoxFit.fill);
    expect(img.calculateLayout(BoxConstraints.loose(300, Infinity), { x: 0, y: 0 }, ctx)).toEqual({
      width: 300,
      height: 150,
    });
    // Offered a height only (a Row of fixed height): scaled down to it, the width follows.
    expect(img.calculateLayout(BoxConstraints.loose(Infinity, 50), { x: 0, y: 0 }, ctx)).toEqual({
      width: 100,
      height: 50,
    });
    // Both bounded: the tighter one wins, so the ratio holds.
    expect(img.calculateLayout(BoxConstraints.loose(300, 50), { x: 0, y: 0 }, ctx)).toEqual({
      width: 100,
      height: 50,
    });
    // More than enough offered: its own size, not stretched.
    expect(img.calculateLayout(BoxConstraints.loose(1000, 1000), { x: 0, y: 0 }, ctx)).toEqual({
      width: 600,
      height: 300,
    });
    // Nothing offered: its own size: 800 x 400 px at 96 dpi.
    expect(
      img.calculateLayout(new BoxConstraints(0, Infinity, 0, Infinity), { x: 0, y: 0 }, ctx),
    ).toEqual({
      width: 600,
      height: 300,
    });
  });

  it("an explicit fit always wins over the auto-fill default", () => {
    expect(Image(new FakeImage(400, 200), { width: 100, fit: "contain" }).getProps().fit).toBe(
      BoxFit.contain,
    );
  });

  it("re-resolves the factor on every layout pass instead of freezing it (fragmentation-safe)", async () => {
    const img = Image(new FakeImage(400, 200), { width: "50%" });
    await load(img);
    const first = img.calculateLayout(BoxConstraints.loose(400, Infinity), { x: 0, y: 0 }, ctx);
    expect(first.width).toBe(200);
    // A second pass at a narrower width must recompute, not stay frozen at 200.
    const second = img.calculateLayout(BoxConstraints.loose(300, Infinity), { x: 0, y: 0 }, ctx);
    expect(second.width).toBe(150);
    expect(second.height).toBe(75); // aspect follows the re-resolved width
  });
});

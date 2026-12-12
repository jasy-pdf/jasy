import { describe, it, expect, afterEach, vi } from "vitest";
import { Jimp } from "jimp";
import {
  Box,
  Column,
  Document,
  Flow,
  Image,
  LayoutBuilder,
  Page,
  PageBuilder,
  Region,
  Svg,
  Text,
  renderToBytes,
} from "../../../src/lib/api/index.ts";
import { CustomBytesImage } from "../../../src/lib/elements/image-element.ts";
import { Resources } from "../../../src/lib/load/resources.ts";
import { drawnNodes } from "../support/drawn.ts";
import { buildTestTtf } from "../utils/ttf-fixture.ts";

const png = async (w: number, h: number) =>
  new Uint8Array(await new Jimp({ width: w, height: h, color: 0x1450aaff }).getBuffer("image/png"));
const ok = (bytes: Uint8Array) =>
  ({ ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer }) as unknown as Response;
const down = () => ({ ok: false, status: 503 }) as unknown as Response;
const serve = (files: Record<string, Uint8Array | null>) => {
  const fetch = vi.fn(async (url: string) => {
    const file = files[String(url)];
    return file ? ok(file) : down();
  });
  vi.stubGlobal("fetch", fetch);
  return (url: string) => fetch.mock.calls.filter(([u]) => String(u) === url).length;
};
afterEach(() => vi.unstubAllGlobals());

describe("loading around layout", () => {
  it("a CustomImage that knows its size still gets init() before it is drawn", async () => {
    const bytes = await png(10, 10);
    let inited = false;
    class Prepared extends CustomBytesImage {
      override async init() {
        inited = true;
      }
      override getFileData() {
        if (!inited) throw new Error("not initialised");
        return super.getFileData();
      }
    }
    const img = new Prepared(bytes);
    expect(img.dimensionsNow()).toBeDefined();
    await renderToBytes(Document([Page([Image(img, { width: 50 })])]));
    expect(inited).toBe(true);
  });

  it("one URL as an image and as a failed sequence's fallback is fetched once", async () => {
    const CDN = "https://two-roles-fallback.emoji.example/";
    const THUMB = `${CDN}1f44d.png`;
    const fetched = serve({ [THUMB]: await png(10, 10) });
    await renderToBytes(
      Document({ emoji: { url: CDN } }, [
        Page([PageBuilder(() => Image(THUMB, { width: 20 })), Text("👍🏽", { font: "Body" })]),
      ]),
      { fonts: { Body: buildTestTtf() } },
    );
    expect(fetched(THUMB)).toBe(1);
  });

  it("a Flow whose template holds a sized URL image keeps its text", async () => {
    const URL = "https://flow-template.example/a.png";
    serve({ [URL]: await png(10, 10) });
    const [nodes] = await drawnNodes(() =>
      renderToBytes(
        Document([
          Page([
            Flow(
              {
                template: () =>
                  LayoutBuilder(() =>
                    Column([Image(URL, { width: 20, height: 20 }), Region({ height: 100 })]),
                  ),
              },
              [Text("flowing words")],
            ),
          ]),
        ]),
      ),
    );
    expect(nodes!.some((n) => n.type === "text" && n.text.includes("flowing"))).toBe(true);
  });

  it("a header SVG per page number does not fail a valid multipage render", async () => {
    const svg = (n: number) => `https://header-per-page.example/h${n}.svg`;
    const SVG =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10"/></svg>';
    const files: Record<string, Uint8Array> = {};
    for (let n = 1; n <= 9; n++) files[svg(n)] = new TextEncoder().encode(SVG);
    serve(files);
    const header = PageBuilder(({ pageNumber }) => Svg(svg(pageNumber), { width: 300 }));
    const items = Array.from({ length: 9 }, () => Box({ height: 100, flexShrink: 0 }, []));
    const pages = await drawnNodes(() =>
      renderToBytes(
        Document([
          Page({ size: { width: 400, height: 400 }, margin: 20, header }, [Column(items)]),
        ]),
      ),
    );
    expect(pages.length).toBe(5);
  });

  it("an image of the author's own that first appears in a later round still sizes its page", async () => {
    // Pages 1-2 have URL headers; the third page, made by the second round, a reusable own image.
    const svg = (n: number) => `https://own-late.example/h${n}.svg`;
    const SVG =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10"/></svg>';
    serve({ [svg(1)]: new TextEncoder().encode(SVG), [svg(2)]: new TextEncoder().encode(SVG) });
    class Lazy extends CustomBytesImage {
      override dimensionsNow() {
        return undefined;
      }
    }
    const own = new Lazy(await png(40, 20));
    const header = PageBuilder(({ pageNumber }) =>
      pageNumber <= 2 ? Svg(svg(pageNumber), { width: 300 }) : Image(own, { width: 300 }),
    );
    const boxes = Array.from({ length: 7 }, () =>
      Box({ height: 80, flexShrink: 0, bg: "red" }, []),
    );
    const pages = await drawnNodes(() =>
      renderToBytes(
        Document([
          Page({ size: { width: 400, height: 400 }, margin: 20, header }, [Column(boxes)]),
        ]),
      ),
    );
    let drawn = 0;
    for (const nodes of pages)
      for (const n of nodes)
        if (n.type === "rect") {
          drawn++;
          // Below a 150pt header, above the bottom margin.
          expect(n.y).toBeGreaterThanOrEqual(170 - 1e-6);
          expect(n.y + n.height).toBeLessThanOrEqual(380 + 1e-6);
        }
    expect(drawn).toBe(7);
  });

  it("an own image created anew on every layout ends the repeats without moving the epoch", async () => {
    class Lazy extends CustomBytesImage {
      override dimensionsNow() {
        return undefined;
      }
    }
    const bytes = await png(40, 20);
    const resources = new Resources();
    resources.ownImage(new Lazy(bytes), true);
    expect(resources.noted.changesSize).toBe(true);
    await resources.loadNoted();
    const epoch = resources.epoch;
    // The next layout reads nothing the load brought: a new image again.
    resources.ownImage(new Lazy(bytes), true);
    expect(resources.noted.changesSize).toBe(false);
    await resources.loadNoted();
    expect(resources.epoch).toBe(epoch);
  });
});

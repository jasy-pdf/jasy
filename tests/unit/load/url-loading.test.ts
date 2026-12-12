import { describe, it, expect, afterEach, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Jimp } from "jimp";
import {
  Column,
  Document,
  Image,
  LayoutBuilder,
  Page,
  PageBuilder,
  Svg,
  Table,
  Text,
  measure,
  renderToBytes,
} from "../../../src/lib/api/index.ts";
import type { Diagnostic } from "../../../src/lib/common/diagnostics.ts";
import type { IRNode, TextRun } from "../../../src/lib/ir/display-list.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import { drawnNodes } from "../support/drawn.ts";
import { buildAstralTtf, buildTestTtf } from "../utils/ttf-fixture.ts";

// Everything behind a URL is loaded by the Load layer, once per URL and render, before what needs it is
// laid out - also what a PageBuilder or a LayoutBuilder only builds during layout, also what one page
// alone shows. No renderer and no element fetches. `fetch` is stubbed: no test reaches the network.

const png = async (w: number, h: number) =>
  new Uint8Array(await new Jimp({ width: w, height: h, color: 0x1450aaff }).getBuffer("image/png"));
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10"/></svg>';

const ok = (bytes: Uint8Array) =>
  ({ ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer }) as unknown as Response;
const down = () => ({ ok: false, status: 503 }) as unknown as Response;

/** Serves `files` by URL and counts every request. */
const serve = (files: Record<string, Uint8Array | null>) => {
  const fetch = vi.fn(async (url: string) => {
    const file = files[String(url)];
    return file ? ok(file) : down();
  });
  vi.stubGlobal("fetch", fetch);
  return (url: string) => fetch.mock.calls.filter(([u]) => String(u) === url).length;
};

afterEach(() => vi.unstubAllGlobals());

const WIDE = "https://x.example/wide.png";
const LOGO = "https://x.example/logo.svg";

const images = (nodes: IRNode[]) =>
  nodes
    .filter((n) => n.type === "image")
    .map((n) => [(n as { width: number }).width, (n as { height: number }).height]);

const render = (pages: ReturnType<typeof Page>[], seen: Diagnostic[] = []) =>
  drawnNodes(() => renderToBytes(Document(pages), { onDiagnostic: (d) => seen.push(d) }));

const page = (children: PDFElement[]) =>
  Page({ size: { width: 400, height: 400 }, margin: 20 }, children);

describe("an image from a URL that is first built during layout", () => {
  it("keeps its ratio in a PageBuilder, fetched once, and nothing is reported", async () => {
    const fetched = serve({ [WIDE]: await png(40, 20) });
    const seen: Diagnostic[] = [];
    const [nodes] = await render([page([PageBuilder(() => Image(WIDE, { width: 100 }))])], seen);
    expect(images(nodes!)).toEqual([[100, 50]]);
    expect(fetched(WIDE)).toBe(1);
    expect(seen).toEqual([]);
  });

  it("keeps its ratio in a LayoutBuilder, fetched once, and nothing is reported", async () => {
    const fetched = serve({ [WIDE]: await png(40, 20) });
    const seen: Diagnostic[] = [];
    const [nodes] = await render([page([LayoutBuilder(() => Image(WIDE, { width: 100 }))])], seen);
    expect(images(nodes!)).toEqual([[100, 50]]);
    expect(fetched(WIDE)).toBe(1);
    expect(seen).toEqual([]);
  });

  it("is drawn on the one page that builds it, from a header that knows its page number", async () => {
    const fetched = serve({ [WIDE]: await png(40, 20) });
    const header = PageBuilder(({ pageNumber }) =>
      pageNumber === 2 ? Image(WIDE, { width: 100 }) : Text("first page"),
    );
    const body = Column(Array.from({ length: 60 }, (_, i) => Text(`Line ${i + 1}`))) as ReturnType<
      typeof Image
    >;
    const seen: Diagnostic[] = [];
    const pages = await render(
      [Page({ size: { width: 400, height: 400 }, margin: 20, header }, [body])],
      seen,
    );
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(images(pages[0]!)).toEqual([]);
    expect(images(pages[1]!)).toEqual([[100, 50]]);
    expect(fetched(WIDE)).toBe(1);
    expect(seen.filter((d) => d.code === "image-unsized")).toEqual([]);
  });

  it("an SVG keeps its ratio in a PageBuilder with only a width", async () => {
    serve({ [LOGO]: new TextEncoder().encode(SVG) });
    const seen: Diagnostic[] = [];
    const [nodes] = await render([page([PageBuilder(() => Svg(LOGO, { width: 40 }))])], seen);
    const drawn = nodes!.filter((n) => n.type === "path");
    expect(drawn.length).toBeGreaterThan(0);
    expect(seen).toEqual([]);
  });

  it("is drawn with both sides given too - what is drawn is loaded, whether its size was needed or not", async () => {
    const fetched = serve({ [WIDE]: await png(40, 20) });
    const [nodes] = await render([
      page([PageBuilder(() => Image(WIDE, { width: 100, height: 30 }))]),
    ]);
    expect(images(nodes!)).toEqual([[100, 30]]);
    expect(fetched(WIDE)).toBe(1);
  });

  it("pushes what follows it down by its real height, in a LayoutBuilder in a Column", async () => {
    serve({ [WIDE]: await png(40, 20) });
    const [nodes] = await render([
      page([
        Column([LayoutBuilder(() => Image(WIDE, { width: 100 })), Text("below")]) as ReturnType<
          typeof Image
        >,
      ]),
    ]);
    const image = nodes!.find((n) => n.type === "image") as { y: number; height: number };
    const below = nodes!.find(
      (n) => n.type === "text" && (n as TextRun).text === "below",
    ) as TextRun;
    expect(image.height).toBe(50);
    expect(below.y).toBeGreaterThan(image.y + image.height);
  });

  it("is measured at its real size by `measure`, as it is drawn", async () => {
    serve({ [WIDE]: await png(40, 20) });
    expect(
      await measure(
        LayoutBuilder(() => Image(WIDE, { width: 100 })),
        { width: 300 },
      ),
    ).toEqual({
      width: 100,
      height: 50,
    });
  });

  it("a dead link in a builder stops the render naming the URL, as one outside does", async () => {
    serve({});
    await expect(
      renderToBytes(Document([page([LayoutBuilder(() => Image(WIDE, { width: 100 }))])])),
    ).rejects.toThrow(/image at https:\/\/x\.example\/wide\.png could not be fetched: HTTP 503/);
  });
});

describe("one fetch per URL and render", () => {
  it("wherever the URL sits: twice in the body, a table, a PageBuilder, a LayoutBuilder", async () => {
    const fetched = serve({ [WIDE]: await png(40, 20) });
    await render([
      page([
        Image(WIDE, { width: 50 }),
        Image(WIDE, { width: 60 }),
        Table({ columns: ["auto"] }, [[Image(WIDE, { width: 70 })]]) as ReturnType<typeof Image>,
        PageBuilder(() => Image(WIDE, { width: 80 })),
        LayoutBuilder(() => Image(WIDE, { width: 90 })),
      ]),
    ]);
    expect(fetched(WIDE)).toBe(1);
  });

  it("a render is a snapshot: the next render of the same document asks again", async () => {
    const fetched = serve({ [WIDE]: await png(40, 20) });
    const doc = Document([page([Image(WIDE, { width: 50 })])]);
    await renderToBytes(doc);
    await renderToBytes(doc);
    expect(fetched(WIDE)).toBe(2);
  });
});

describe("a layout that is repeated once things are loaded", () => {
  it("reports what it finds once, as the same document without a builder does", async () => {
    serve({ [WIDE]: await png(40, 20) });
    const long = () => Text("Unbreakable".repeat(40));
    const count = async (extra: PDFElement[]) => {
      const seen: Diagnostic[] = [];
      await render([page([long(), ...extra])], seen);
      return seen.map((d) => d.code);
    };
    const plain = await count([]);
    expect(plain.length).toBeGreaterThan(0);
    expect(await count([LayoutBuilder(() => Image(WIDE, { width: 50, height: 25 }))])).toEqual(
      plain,
    );
  });
});

describe("an emoji from an image source", () => {
  // Emoji images are shared by every render in the process, so each test has a CDN of its own.
  const cdn = (name: string) => `https://${name}.emoji.example/`;
  const runs = (nodes: IRNode[]) => nodes.filter((n): n is TextRun => n.type === "text");

  it("is fetched once however often it appears - also by the next render", async () => {
    const CDN = cdn("once");
    const GRIN = `${CDN}1f600.png`;
    const fetched = serve({ [GRIN]: await png(8, 8) });
    const doc = Document({ emoji: { url: CDN } }, [
      Page([Text("😀 and 😀 and 😀", { font: "Body" })]),
    ]);
    const [nodes] = await drawnNodes(() => renderToBytes(doc, { fonts: { Body: buildTestTtf() } }));
    expect(nodes!.filter((n) => n.type === "image")).toHaveLength(3);
    await renderToBytes(doc, { fonts: { Body: buildTestTtf() } });
    expect(fetched(GRIN)).toBe(1);
  });

  it("loaded by an earlier render costs the next one no second layout", async () => {
    const CDN = cdn("no-relayout");
    serve({ [`${CDN}1f600.png`]: await png(8, 8) });
    let layouts = 0;
    const doc = (emoji: boolean) =>
      Document(emoji ? { emoji: { url: CDN } } : {}, [
        Page([
          Text(emoji ? "A 😀" : "A", { font: "Body" }),
          LayoutBuilder(() => (layouts++, Text("counted"))),
        ]),
      ]);
    const fonts = { Body: buildTestTtf() };
    await renderToBytes(doc(true), { fonts });
    layouts = 0;
    await renderToBytes(doc(false), { fonts });
    const plain = layouts;
    layouts = 0;
    await renderToBytes(doc(true), { fonts });
    expect(layouts).toBe(plain);
  });

  it("that does not load comes from a font in the stack that has it", async () => {
    serve({});
    const doc = Document({ emoji: { url: cdn("down-font") } }, [
      Page([Text("A😀B", { font: ["Body", "Astral"], size: 100 })]),
    ]);
    const [nodes] = await drawnNodes(() =>
      renderToBytes(doc, { fonts: { Body: buildTestTtf(), Astral: buildAstralTtf() } }),
    );
    expect(nodes!.filter((n) => n.type === "image")).toEqual([]);
    expect(runs(nodes!).map((r) => [r.text, r.fontFamily])).toContainEqual(["😀", "Astral"]);
  });

  it("that does not load and no font draws is removed and reported - no blank gap", async () => {
    serve({});
    const missing: string[] = [];
    const seen: Diagnostic[] = [];
    const doc = Document({ emoji: { url: cdn("down-none") } }, [
      Page([Text("A😀B", { font: "Body", size: 100 })]),
    ]);
    const [nodes] = await drawnNodes(() =>
      renderToBytes(doc, {
        fonts: { Body: buildTestTtf() },
        onMissingGlyphs: (chars) => missing.push(...chars),
        onDiagnostic: (d) => seen.push(d),
      }),
    );
    expect(missing).toEqual(["😀"]);
    expect(seen.map((d) => d.code)).toContain("missing-glyphs");
    // Drawn exactly as "AB" is: the emoji leaves nothing behind.
    const [plain] = await drawnNodes(() =>
      renderToBytes(Document([Page([Text("AB", { font: "Body", size: 100 })])]), {
        fonts: { Body: buildTestTtf() },
      }),
    );
    const at = (list: IRNode[]) => runs(list).map((r) => [r.text, r.x, r.y]);
    expect(at(nodes!)).toEqual(at(plain!));
  });
});

describe("an emoji sequence from an image source that does not load", () => {
  const cdn = (name: string) => `https://${name}.emoji.example/`;

  it("is measured as it is drawn, and paginates like the text without it", async () => {
    serve({});
    const fonts = { Body: buildTestTtf() };
    const document = Document({ emoji: { url: cdn("seq-measure") } }, []);
    for (const emoji of ["🇩🇪", "👨‍👩‍👧"]) {
      const size = await measure(Text(`A${emoji}B`, { font: "Body", size: 100 }), {
        document,
        fonts,
      });
      const plain = await measure(Text("AB", { font: "Body", size: 100 }), { fonts });
      expect(size.width).toBeCloseTo(plain.width, 6);
    }
    const pages = async (text: string, url?: string) =>
      (
        await drawnNodes(() =>
          renderToBytes(
            Document(url ? { emoji: { url } } : {}, [
              Page(
                { size: { width: 300, height: 300 }, margin: 20 },
                Array.from({ length: 30 }, (_, i) =>
                  Text(`Row ${i} ${text} end`, { font: "Body" }),
                ),
              ),
            ]),
            { fonts },
          ),
        )
      ).length;
    expect(await pages("🇩🇪".repeat(12), cdn("seq-pages"))).toBe(await pages(""));
  });
});

describe("one URL in two roles", () => {
  it("is fetched once: an emoji image that is also an Image", async () => {
    const CDN = "https://two-roles.emoji.example/";
    const GRIN = `${CDN}1f600.png`;
    const fetched = serve({ [GRIN]: await png(40, 20) });
    const [nodes] = await drawnNodes(() =>
      renderToBytes(
        Document({ emoji: { url: CDN } }, [
          Page([Text("😀", { font: "Body" }), PageBuilder(() => Image(GRIN, { width: 100 }))]),
        ]),
        { fonts: { Body: buildTestTtf() } },
      ),
    );
    expect(images(nodes!)).toContainEqual([100, 50]);
    expect(fetched(GRIN)).toBe(1);
  });
});

describe("the layers", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
    });

  it("the writer and its page and catalog assembly reach no element, no layout, no SVG reader", () => {
    // Every module the writer loads at run time: value imports, side-effect imports and re-exports
    // (an `import type` / `export type` is erased).
    const seen = new Set<string>();
    // The field faces are the documented exception: they draw through the producers.
    const walk = (file: string) => {
      if (seen.has(file) || file.includes("forms/appearance")) return;
      seen.add(file);
      const source = readFileSync(file, "utf8");
      for (const [, names, from] of source.matchAll(
        /^(?:import|export) (type )?(?:[^";]*?from )?"(\.[^"]+)";/gm,
      ))
        if (!names) walk(join(dirname(file), from!));
    };
    walk("src/lib/utils/pdf-object-manager.ts");
    for (const file of files("src/lib/writer")) walk(file);
    expect(seen.size).toBeGreaterThan(10);
    expect(
      [...seen].filter((f) => /src\/lib\/(elements|svg|layout)\//.test(f.split("\\").join("/"))),
    ).toEqual([]);
  });

  it("no element and no renderer fetches or loads - only the Load layer does", () => {
    const offenders = [...files("src/lib/elements"), ...files("src/lib/renderer")].filter((path) =>
      /fetch-bytes|\bfetch\(|\.init\(|\.load\(|resolveIntrinsicSize/.test(
        readFileSync(path, "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
  });
});

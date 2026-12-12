import { describe, it, expect } from "vitest";
import {
  Box,
  Column,
  Document,
  Page,
  PageBreak,
  PageBuilder,
  Text,
  renderToBytes,
} from "../../../src/lib/api/index.ts";
import type { Diagnostic } from "../../../src/lib/common/diagnostics.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import { drawnNodes } from "../support/drawn.ts";

// A 300pt page with a 20pt margin: the body must end at 280.
const BOTTOM = 280;
const SIZE = 12;
const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => Text(`Line ${i + 1}`, { size: SIZE }));
const tall = () =>
  Column([
    Text("Tall", { size: SIZE }),
    Text("header", { size: SIZE }),
    Text("here", { size: SIZE }),
  ]);

async function render(header: PDFElement, count = 60) {
  const seen: Diagnostic[] = [];
  const pages = await drawnNodes(() =>
    renderToBytes(
      Document([
        Page({ size: { width: 300, height: 300 }, margin: 20, header }, [Column(lines(count))]),
      ]),
      { onDiagnostic: (d) => seen.push(d) },
    ),
  );
  const body = pages.map((nodes) =>
    nodes.flatMap((n) => (n.type === "text" && n.text.startsWith("Line ") ? [n] : [])),
  );
  return { body, seen };
}

describe("a header that is taller on a later page", () => {
  it("gets its body paginated against its own height - nothing runs past the page", async () => {
    const { body, seen } = await render(
      PageBuilder(({ pageNumber }) => (pageNumber === 3 ? tall() : Text("short", { size: SIZE }))),
    );
    // Every line is drawn once, and inside the page.
    const all = body.flat();
    expect(all.map((r) => r.text)).toEqual(lines(60).map((_, i) => `Line ${i + 1}`));
    for (const run of all) expect(run.y + 0.225 * SIZE).toBeLessThanOrEqual(BOTTOM + 1e-6);
    expect(seen).toEqual([]);
    // Page 3 holds two lines fewer than page 2: its header is three lines, not one.
    expect(body[2]!.length).toBe(body[1]!.length - 2);
  });

  const growsWithCount = () =>
    PageBuilder(({ pageCount }) => (pageCount > 1 ? tall() : Text("short", { size: SIZE })));

  it("that grows with the page count gets its body paginated against the final header", async () => {
    const { body, seen } = await render(growsWithCount());
    const all = body.flat();
    expect(all.map((r) => r.text)).toEqual(lines(60).map((_, i) => `Line ${i + 1}`));
    for (const run of all) expect(run.y + 0.225 * SIZE).toBeLessThanOrEqual(BOTTOM + 1e-6);
    expect(seen).toEqual([]);
  });

  it("that grows with the count on a page that fits whole keeps its body above the footer", async () => {
    // The middle of three one-sheet pages: built for "2 pages" its body fits, for the real 3 it does not.
    const seen: Diagnostic[] = [];
    const header = PageBuilder(({ pageCount }) => Box({ height: pageCount === 2 ? 20 : 40 }, []));
    const footer = Box({ height: 20 }, []);
    const pg = () =>
      Page({ size: { width: 300, height: 300 }, margin: 20, header, footer }, [
        Column(lines(11).map((t) => t)),
      ]);
    const pages = await drawnNodes(() =>
      renderToBytes(Document([pg(), pg(), pg()]), { onDiagnostic: (d) => seen.push(d) }),
    );
    for (const nodes of pages)
      for (const n of nodes)
        if (n.type === "text") expect(n.y + 0.225 * SIZE).toBeLessThanOrEqual(BOTTOM - 20 + 1e-6);
    expect(seen).toEqual([]);
  });

  it("behaves as a header that had its final height from the start", async () => {
    const doc = (header: PDFElement) =>
      Document([
        Page({ size: { width: 300, height: 300 }, margin: 20, header }, [
          Column([Box({ height: 230 }, []), PageBreak(), Text("next")]),
        ]),
      ]);
    const outcome = (header: PDFElement) =>
      renderToBytes(doc(header)).then(
        () => "rendered",
        (e: Error) => e.message,
      );
    const grows = PageBuilder(({ pageCount }) => Box({ height: pageCount > 1 ? 40 : 20 }, []));
    expect(await outcome(grows)).toBe(await outcome(Box({ height: 40 }, [])));
  });

  it("that changes the count round and round is reported, and drawn without cutting", async () => {
    // Short, 34 lines take 2 pages; tall (only "of 2"), 3 - which makes it short again.
    const { body, seen } = await render(
      PageBuilder(({ pageCount }) => (pageCount === 2 ? tall() : Text("short", { size: SIZE }))),
      34,
    );
    expect(seen.map((d) => d.code)).toEqual(["page-count-unstable"]);
    const all = body.flat();
    expect(all).toHaveLength(34);
    for (const run of all) expect(run.y + 0.225 * SIZE).toBeLessThanOrEqual(BOTTOM + 1e-6);
  });

  it("that changes the count round and round is drawn as it was laid out - nothing overlaps", async () => {
    // "of 2": a short header and a tall gap at the end make 3 pages; "of 3": a tall header and no gap, 2.
    const seen: Diagnostic[] = [];
    const header = PageBuilder(({ pageCount }) =>
      pageCount === 3 ? tall() : Text("short", { size: SIZE }),
    );
    const gap = PageBuilder(({ pageCount }) => Box({ height: pageCount === 2 ? 200 : 0 }, []));
    const pages = await drawnNodes(() =>
      renderToBytes(
        Document([
          Page({ size: { width: 300, height: 300 }, margin: 20, header }, [
            Column([...lines(30), gap]),
          ]),
        ]),
        { onDiagnostic: (d) => seen.push(d) },
      ),
    );
    expect(seen.map((d) => d.code)).toContain("page-count-unstable");
    let drawn = 0;
    for (const nodes of pages) {
      const texts = nodes.flatMap((n) => (n.type === "text" ? [n] : []));
      const headerBottom = Math.max(
        ...texts.filter((r) => !r.text.startsWith("Line ")).map((r) => r.y + 0.225 * SIZE),
      );
      for (const r of texts.filter((r) => r.text.startsWith("Line "))) {
        drawn++;
        expect(r.y - 0.931 * SIZE).toBeGreaterThanOrEqual(headerBottom - 1e-6);
        expect(r.y + 0.225 * SIZE).toBeLessThanOrEqual(BOTTOM + 1e-6);
      }
    }
    expect(drawn).toBe(30);
  });

  it("that grows where the body still fits is not reported", async () => {
    const seen: Diagnostic[] = [];
    await renderToBytes(
      Document([
        Page({ size: { width: 300, height: 300 }, margin: 20, header: growsWithCount() }, [
          Column([...lines(2), PageBreak(), ...lines(2)]),
        ]),
      ]),
      { onDiagnostic: (d) => seen.push(d) },
    );
    expect(seen).toEqual([]);
  });

  it("is paginated once when nothing reads the count", async () => {
    let builds = 0;
    await render(
      PageBuilder(({ pageNumber }) => (builds++, Text(`p${pageNumber}`, { size: SIZE }))),
    );
    const once = builds;
    builds = 0;
    await render(
      PageBuilder(
        ({ pageNumber, pageCount }) => (
          builds++,
          Text(`p${pageNumber}/${pageCount}`, { size: SIZE })
        ),
      ),
    );
    expect(builds).toBeGreaterThan(once);
    expect(once).toBeGreaterThan(0);
  });
});

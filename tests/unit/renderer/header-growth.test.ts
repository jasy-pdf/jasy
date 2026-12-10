import { describe, it, expect } from "vitest";
import {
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

async function render(header: PDFElement, onOverflow?: "warn") {
  const seen: Diagnostic[] = [];
  const pages = await drawnNodes(() =>
    renderToBytes(
      Document([
        Page({ size: { width: 300, height: 300 }, margin: 20, header }, [Column(lines(60))]),
      ]),
      { onDiagnostic: (d) => seen.push(d), onOverflow },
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

  it("that only grows once the page count is known fails the render, as any overflow", async () => {
    await expect(render(growsWithCount())).rejects.toThrow(
      /taller than when the body was paginated/,
    );
  });

  it("that only grows once the page count is known is reported, never cut off in silence", async () => {
    const { seen } = await render(growsWithCount(), "warn");
    const clipped = seen.filter((d) => d.code === "overflow-clipped");
    expect(clipped.length).toBeGreaterThan(0);
    expect(clipped[0]!.page).toBe(1);
    expect(clipped[0]!.message).toMatch(/header/);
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
});

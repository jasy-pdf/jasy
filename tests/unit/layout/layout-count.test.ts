import { describe, it, expect, vi, afterEach } from "vitest";
import { Box, Document, Expanded, Page, Row, Text, renderToBytes } from "../../../src/lib/index.ts";
import { TextElement } from "../../../src/lib/elements/text-element.ts";
import { deeplyNested } from "../support/deep-nesting.ts";

// How often a leaf is laid out per render must not grow with how deep it is nested. It used to double
// at every flex level - measured, then laid out again to be placed - so 48 leaves eight levels deep
// were laid out 10,240 times each. A regression back to that fails here, not in a benchmark.

afterEach(() => vi.restoreAllMocks());

const layoutsPerLeaf = async (depth: number) => {
  const spy = vi.spyOn(TextElement.prototype, "calculateLayout");
  await renderToBytes(Document([Page({ size: "A3", margin: 20 }, deeplyNested(depth))]));
  return spy.mock.calls.length / 48;
};

describe("layout cost does not grow with nesting depth", () => {
  it("a leaf eight levels deep is laid out a handful of times, not 2^8", async () => {
    expect(await layoutsPerLeaf(8)).toBeLessThanOrEqual(3);
  });

  it("depth does not change it", async () => {
    expect(await layoutsPerLeaf(8)).toBe(await layoutsPerLeaf(2));
  });
});

describe("a wrapping Row asks each flex child's content floor once", () => {
  // Choosing the lines tries every child against every candidate line; what its content needs does not
  // depend on the line, so asking it per try turned linear work quadratic.
  const intrinsicPerChild = async (n: number) => {
    const spy = vi.spyOn(TextElement.prototype, "minIntrinsicMain");
    const kids = Array.from({ length: n }, () => Expanded(Box([Text("some words here")])));
    await renderToBytes(Document([Page([Row({ wrap: true }, kids)])]));
    const calls = spy.mock.calls.length / n;
    spy.mockRestore();
    return calls;
  };

  it("however many children share the Row", async () => {
    expect(await intrinsicPerChild(120)).toBe(await intrinsicPerChild(30));
  });
});

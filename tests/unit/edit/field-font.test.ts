import { describe, it, expect, vi } from "vitest";
import { keptEntries, writerSink } from "../../../src/lib/edit/field-font.ts";
import { PdfDocument } from "../../../src/lib/edit/document.ts";
import { IncrementalWriter } from "../../../src/lib/edit/writer.ts";
import { get } from "../../../src/lib/edit/objects.ts";
import { PaintRegistry } from "../../../src/lib/utils/paint-registry.ts";
import { Color } from "../../../src/lib/common/color.ts";
import { Document, Page, Text, renderToBytes } from "../../../src/lib/api/index.ts";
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

describe("writerSink - a face's shading objects in an update", () => {
  it("reports a stream that fails to encipher at flush, not as an unhandled rejection", async () => {
    const doc = await PdfDocument.open(await renderToBytes(Document([Page([Text("x")])])));
    const failing = { encryptForWrite: () => Promise.reject(new Error("cipher")) } as never;
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const sink = writerSink(failing, new IncrementalWriter(doc));
      sink.stream("<< >>", new Uint8Array([1]));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
      await expect(sink.flush()).rejects.toThrow("cipher");
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("writes a gradient's streams compressed and enciphered, readable with the password", async () => {
    const original = await renderToBytes(Document([Page([Text("x")])]), {
      encrypt: { userPassword: "pw" },
    });
    const doc = await PdfDocument.open(original, { password: "pw" });
    const writer = new IncrementalWriter(doc);
    const sink = writerSink(doc, writer);
    // Stops of different alpha: a sampled color function and a soft-mask group, both streams.
    const paint = new PaintRegistry(sink);
    const { shading, gs } = paint.registerGradient({
      type: "linear",
      x0: 0,
      y0: 0,
      x1: 10,
      y1: 0,
      stops: [
        { offset: 0, color: new Color(255, 0, 0, 1) },
        { offset: 1, color: new Color(0, 0, 255, 0.5) },
      ],
      extend: "pad",
    });
    expect([shading, gs]).toEqual(["Sh1", "GS1"]);
    await sink.flush();
    const bytes = writer.save();
    expect(new TextDecoder("latin1").decode(bytes.subarray(original.length))).not.toContain(
      "/Sh0 sh",
    );
    const reread = await PdfDocument.open(bytes, { password: "pw" });
    const state = reread.getObject(paint.extGStates().get("GS1")!);
    const group = reread.resolve(get(get(state, "SMask"), "G"));
    expect(new TextDecoder("latin1").decode(reread.streamData(group as never))).toBe("/Sh0 sh");
  });
});

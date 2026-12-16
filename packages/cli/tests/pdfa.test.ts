import { describe, it, expect } from "vitest";
import { renderZugferd } from "@jasy/e-invoice";
import { checkPdfA3 } from "../src/core/pdfa.ts";
import type { PdfObject } from "../../../src/lib/edit/objects.ts";
import { withObjectStreams } from "./support/object-streams.ts";

const invoice = {
  number: "RE-1",
  issueDate: "2026-06-19",
  currency: "EUR",
  seller: {
    name: "M GmbH",
    vatId: "DE123456789",
    address: { city: "Berlin", postCode: "10115", country: "DE" },
  },
  buyer: { name: "K AG", address: { city: "Bonn", postCode: "53113", country: "DE" } },
  lines: [
    {
      name: "Service",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 100,
      vat: { category: "S" as const, ratePercent: 19 },
    },
  ],
};

describe("checkPdfA3 — structural PDF/A-3 + ZUGFeRD checks", () => {
  it("passes a conformant ZUGFeRD PDF/A-3 (every structural check green)", async () => {
    const { bytes } = await renderZugferd(invoice);
    const report = checkPdfA3(bytes);
    expect(report.ok).toBe(true);
    expect(report.checks.every((c) => c.ok)).toBe(true);
  });

  it("flags a PDF that lost its PDF/A identification", async () => {
    const { bytes } = await renderZugferd(invoice);
    const tampered = Buffer.from(
      Buffer.from(bytes)
        .toString("latin1")
        .replace(/pdfaid:part/g, "pdfaid:xxxx"),
      "latin1",
    );
    const report = checkPdfA3(tampered);
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.id === "pdfa-part")?.ok).toBe(false);
  });
});

/**
 * Most foreign PDFs keep their objects compressed in object streams. A check that searched the raw
 * bytes found nothing there: "missing" where all was present (every FeRD sample failed), and
 * "clean" where JavaScript hid in a compressed object.
 */
describe("checkPdfA3 reads a PDF whose objects sit in object streams", () => {
  const rendered = renderZugferd(invoice).then((r) => r.bytes);
  const root = (bytes: Uint8Array) =>
    Number(/\/Root (\d+) 0 R/.exec(Buffer.from(bytes).toString("latin1"))![1]);

  it("passes it like the same file uncompressed - veraPDF calls both compliant", async () => {
    const bytes = await rendered;
    const packed = withObjectStreams(bytes);
    expect(Buffer.from(packed).toString("latin1")).toContain("/Type /ObjStm");
    const report = checkPdfA3(packed);
    expect(report.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("finds a JavaScript action inside a compressed object", async () => {
    const bytes = await rendered;
    const catalog = root(bytes);
    const script = {
      kind: "dict" as const,
      map: new Map<string, PdfObject>([
        ["S", { kind: "name", name: "JavaScript" }],
        ["JS", { kind: "string", bytes: new TextEncoder().encode("app.alert(1)"), hex: false }],
      ]),
    };
    const packed = withObjectStreams(bytes, (num, object) => {
      if (num === catalog && typeof object === "object" && object && "map" in object) {
        object.map.set("OpenAction", script);
      }
      return object;
    });
    const report = checkPdfA3(packed);
    expect(report.checks.find((c) => c.id === "no-javascript")?.ok).toBe(false);
  });

  it("finds a font without its program inside a compressed object", async () => {
    const packed = withObjectStreams(await rendered, (_num, object) => {
      if (typeof object === "object" && object && "map" in object) {
        const type = object.map.get("Type");
        if (type && typeof type === "object" && "name" in type && type.name === "FontDescriptor") {
          object.map.delete("FontFile2");
        }
      }
      return object;
    });
    const fonts = checkPdfA3(packed).checks.find((c) => c.id === "fonts-embedded");
    expect(fonts?.ok).toBe(false);
  });
});

import { describe, it, expect, afterEach } from "vitest";
import { ModelBuilder } from "../../src/read/builder.ts";
import { readInvoice } from "../../src/read/read-invoice.ts";
import { toUBL } from "../../src/ubl.ts";
import { toCII } from "../../src/cii.ts";
import { computeInvoice } from "../../src/compute.ts";
import type { Invoice } from "../../src/invoice.ts";
import { hardInvoice } from "../support/hard-numbers.ts";

const polluted = () => (Object.prototype as Record<string, unknown>)["text"];

afterEach(() => {
  delete (Object.prototype as Record<string, unknown>)["text"];
});

describe("a value from the file never reaches a prototype", () => {
  it("makes `__proto__` an own key in the builder", () => {
    const builder = new ModelBuilder();
    builder.set("vatExemptionReasons.__proto__.text", [], "x");
    expect(polluted()).toBeUndefined();
    expect(builder.get("vatExemptionReasons.__proto__.text")).toBe("x");
    expect(builder.set("constructor", [], "y")).toBe(true);
  });

  const exempt: Invoice = {
    ...hardInvoice,
    lines: hardInvoice.lines.map((l) => ({ ...l, vat: { category: "E" } })),
    allowancesCharges: [],
    vatExemptionReasons: { E: { text: "Steuerfrei" } },
  };

  it.each([
    ["UBL", toUBL, /(<cac:TaxSubtotal>[\s\S]*?<cac:TaxCategory>\s*)<cbc:ID>E<\/cbc:ID>/],
    [
      "CII",
      toCII,
      /(<ram:ExemptionReason>[^<]*<\/ram:ExemptionReason><ram:BasisAmount>[^<]*<\/ram:BasisAmount>)<ram:CategoryCode>E/,
    ],
  ] as const)(
    "keeps a %s exemption reason of an unknown category out of the model",
    async (_s, write, group) => {
      const xml = write(exempt, computeInvoice(exempt));
      const damaged = xml.replace(group, (_m, head: string) =>
        _s === "UBL" ? `${head}<cbc:ID>__proto__</cbc:ID>` : `${head}<ram:CategoryCode>__proto__`,
      );
      expect(damaged).not.toBe(xml);
      const read = await readInvoice(damaged);
      expect(polluted()).toBeUndefined();
      expect(read.invoice.vatExemptionReasons).toBeUndefined();
      expect(read.extras.map((e) => e.value)).toContain("Steuerfrei");
    },
  );
});

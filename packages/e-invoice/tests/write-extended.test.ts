import { toDecimalString } from "@jasy/decy";
import { describe, expect, it } from "vitest";
import { computeInvoice } from "../src/compute.ts";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";
import { readInvoice } from "../src/read/read-invoice.ts";
import { renderZugferd } from "../src/render.ts";
import { NotInProfileError } from "../src/register-check.ts";
import { en16931Problems } from "../src/profile-check.ts";
import { groupedInvoice, groupedTotals } from "./support/grouped.ts";
import { defaultInvoiceTemplate } from "../src/template.ts";
import { makeFormatters, resolveLabels } from "../src/i18n.ts";
import { printedText } from "./support/printed.ts";

const text = toDecimalString;

describe("writing Factur-X Extended", () => {
  it("bills the detail lines, and a group states the sum below it", () => {
    const c = computeInvoice(groupedInvoice);
    expect(c.lineNets.map(text)).toEqual(groupedTotals.lineNets);
    expect(text(c.lineTotal)).toBe(groupedTotals.lineTotal);
    expect(text(c.chargeTotal)).toBe(groupedTotals.chargeTotal);
    expect(text(c.taxBasisTotal)).toBe(groupedTotals.taxBasisTotal);
    expect(
      c.vatBreakdown.map((g) => ({
        category: g.category,
        ratePercent: g.ratePercent,
        taxableAmount: text(g.taxableAmount),
        taxAmount: text(g.taxAmount),
      })),
    ).toEqual(groupedTotals.vatBreakdown);
    expect(text(c.taxTotal)).toBe(groupedTotals.taxTotal);
    expect(text(c.grandTotal)).toBe(groupedTotals.grandTotal);
    expect(text(c.duePayable)).toBe(groupedTotals.duePayable);
  });

  it("writes the Extended guideline, the line kinds and the figures, and reads back the same", async () => {
    const xml = toCII(groupedInvoice, computeInvoice(groupedInvoice), "extended");
    expect(xml).toContain("urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended");
    const { invoice, profile, warnings } = await readInvoice(xml);
    expect(profile).toBe("extended");
    expect(warnings).toEqual([]);
    expect(invoice.lines.map((l) => l.statusReasonCode)).toEqual(groupedTotals.statusReasonCodes);
    expect(invoice.lines.map((l) => l.totals?.net?.toFixed(2))).toEqual(groupedTotals.lineNets);
    expect(invoice.totals?.lineTotal).toBe(131.77);
    expect(invoice.totals?.chargeTotal).toBe(4.9);
    expect(invoice.totals?.duePayable).toBe(159.04);
    expect(invoice.logisticsCharges?.[0]?.amount).toBe(4.9);
  });

  it("a kind the user states is kept", () => {
    const info = {
      ...groupedInvoice,
      lines: [
        ...groupedInvoice.lines,
        { id: "3", name: "Your next service is due in May", statusReasonCode: "INFORMATION" },
      ],
    };
    const c = computeInvoice(info);
    // Information is not billed: the totals are those without it.
    expect(text(c.lineTotal)).toBe(groupedTotals.lineTotal);
    expect(text(c.grandTotal)).toBe(groupedTotals.grandTotal);
    expect(toCII(info, c, "extended")).toContain(
      "<ram:LineStatusReasonCode>INFORMATION</ram:LineStatusReasonCode>",
    );
  });

  it("renders a ZUGFeRD PDF that says Extended", async () => {
    const { xml, bytes } = await renderZugferd(groupedInvoice, { profile: "extended" });
    expect(xml).toContain("urn:factur-x.eu:1p0:extended");
    const pdf = Buffer.from(bytes).toString("latin1");
    expect(pdf).toContain("<fx:ConformanceLevel>EXTENDED</fx:ConformanceLevel>");
    expect(pdf).toContain("factur-x.xml");
  });

  it("prints the groups, the freight, and no amount for an unpriced note", async () => {
    const info = {
      ...groupedInvoice,
      lines: [
        ...groupedInvoice.lines,
        { id: "3", name: "Next service in May", statusReasonCode: "INFORMATION" },
      ],
    };
    const printed = await printedText(
      defaultInvoiceTemplate(
        info,
        computeInvoice(info),
        resolveLabels("en"),
        makeFormatters("en", "EUR"),
      ),
    );
    expect(printed).toContain("Office starter kit");
    expect(printed).toContain("€91.77"); // the kit's sum, beside its lines
    expect(printed).toContain("Freight");
    expect(printed).toContain("€4.90");
    const note = printed.indexOf("Next service in May");
    expect(note).toBeGreaterThan(-1);
    // The note's row ends without an amount: the next text is the totals, not a €0.00.
    expect(printed.slice(note, note + 6)).not.toContain("€0.00");
  });

  it("prints a free logistics charge too: the XML states it", async () => {
    const free = {
      ...groupedInvoice,
      logisticsCharges: [
        {
          description: "Free shipping",
          amount: 0,
          vat: { category: "S" as const, ratePercent: 19 },
        },
      ],
    };
    const printed = await printedText(
      defaultInvoiceTemplate(
        free,
        computeInvoice(free),
        resolveLabels("en"),
        makeFormatters("en", "EUR"),
      ),
    );
    expect(printed).toContain("Free shipping");
  });

  it("refuses groups that hold each other, stated nets or not", () => {
    const cycle = {
      ...groupedInvoice,
      lines: [
        ...groupedInvoice.lines,
        { id: "A", parentId: "B", name: "Group A", totals: { net: 10 } },
        { id: "B", parentId: "A", name: "Group B", totals: { net: 10 } },
      ],
    };
    expect(() => toCII(cycle, computeInvoice(cycle), "extended")).toThrowError(
      'lines[7] is inside its own group: "A" -> "B" -> "A" (parentId).',
    );
    expect(en16931Problems(cycle, "extended")).toEqual([
      'lines[7] is inside its own group: "A" -> "B" -> "A" (parentId).',
    ]);
  });

  it("a billed line may list its parts as information, never bill them again", () => {
    const set = (kind: string) => ({
      ...groupedInvoice,
      lines: [
        ...groupedInvoice.lines,
        {
          id: "4",
          name: "Safety set",
          quantity: 1,
          unit: "H87",
          netUnitPrice: 100,
          vat: { category: "S" as const, ratePercent: 19 },
          statusReasonCode: "DETAIL",
        },
        {
          id: "4.1",
          parentId: "4",
          name: "Helmet",
          quantity: 1,
          unit: "H87",
          netUnitPrice: 40,
          vat: { category: "S" as const, ratePercent: 19 },
          statusReasonCode: kind,
        },
      ],
    });
    // FeRD's own X06: a set billed once, its parts listed below it.
    expect(() =>
      toCII(set("INFORMATION"), computeInvoice(set("INFORMATION")), "extended"),
    ).not.toThrow();
    expect(() => toCII(set("DETAIL"), computeInvoice(set("DETAIL")), "extended")).toThrowError(
      "lines[7] is billed (DETAIL) and so is lines[8] below it - make lines[7] a GROUP, or the lines below it INFORMATION.",
    );
    // At any depth: a group between them does not make the second one free.
    const [billedSet, helmet] = set("DETAIL").lines.slice(7);
    const deep = {
      ...groupedInvoice,
      lines: [
        ...groupedInvoice.lines,
        billedSet!,
        { id: "4.1", parentId: "4", name: "Head protection" },
        { ...helmet!, id: "4.1.1", parentId: "4.1" },
      ],
    };
    expect(() => toCII(deep, computeInvoice(deep), "extended")).toThrowError(
      "lines[7] is billed (DETAIL) and so is lines[9] below it",
    );
  });

  it("is refused by name in EN 16931, and in UBL", () => {
    expect(() => toCII(groupedInvoice, computeInvoice(groupedInvoice), "en16931")).toThrowError(
      NotInProfileError,
    );
    expect(() => toUBL(groupedInvoice, computeInvoice(groupedInvoice), "extended")).toThrowError(
      /Factur-X Extended is a CII profile/,
    );
  });

  it("refuses a fourth gross price: Extended holds three", () => {
    const prices = (n: number) => ({
      ...groupedInvoice,
      lines: groupedInvoice.lines.map((l) =>
        l.id === "1.1"
          ? {
              ...l,
              grossPrice: { amount: 30 },
              additionalPrices: Array.from({ length: n }, (_, k) => ({
                kind: "gross" as const,
                amount: 31 + k,
                typeCode: "AAA",
              })),
            }
          : l,
      ),
    });
    expect(() => toCII(prices(2), computeInvoice(prices(2)), "extended")).not.toThrow();
    expect(() => toCII(prices(3), computeInvoice(prices(3)), "extended")).toThrowError(
      /Factur-X Extended cannot hold:\n  lines\[1\] has more gross prices than Factur-X Extended allows: 3/,
    );
  });

  it("the pre-flight judges an Extended invoice by Extended", () => {
    expect(en16931Problems(groupedInvoice, "extended")).toEqual([]);
    expect(en16931Problems(groupedInvoice).join("\n")).toMatch(/Factur-X Extended/);
  });

  it("names a sub line whose group does not exist", () => {
    const orphan = {
      ...groupedInvoice,
      lines: [...groupedInvoice.lines, { ...groupedInvoice.lines[1]!, id: "9", parentId: "8" }],
    };
    expect(en16931Problems(orphan, "extended")).toContain(
      'lines[7].parentId "8" names no line - a sub line belongs to a line of this invoice (BR-FXEXT-11).',
    );
    expect(() => toCII(orphan, computeInvoice(orphan), "extended")).toThrowError(/BR-FXEXT-11/);
  });

  it("names a group whose stated net is not the sum below it", () => {
    const wrong = {
      ...groupedInvoice,
      lines: groupedInvoice.lines.map((l) => (l.id === "1" ? { ...l, totals: { net: 90 } } : l)),
    };
    expect(en16931Problems(wrong, "extended")).toContain(
      "lines[0] states the net 90.00, the lines below it add up to 91.77 (BR-FXEXT-08).",
    );
  });
});

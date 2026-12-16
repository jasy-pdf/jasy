import { beforeAll, describe, it, expect } from "vitest";
import { defaultInvoiceTemplate, documentTitle } from "../src/template.ts";
import { computeInvoice } from "../src/compute.ts";
import { resolveLabels, makeFormatters } from "../src/i18n.ts";
import { Invoice } from "../src/invoice.ts";
import { printedText } from "./support/printed.ts";
import { maximalInvoice as maximal } from "./support/maximal.ts";
import { en16931Problems } from "../src/profile-check.ts";
import { renderZugferd } from "../src/render.ts";
import { toCII } from "../src/cii.ts";
import { toUBL } from "../src/ubl.ts";

/**
 * Every field that reaches the XML must reach the PAPER.
 *
 * The defect this exists to prevent is a whole class, not one bug: data enters the model, the CII
 * generator writes it, and the template quietly never shows it. A ZUGFeRD file whose two halves say
 * different things is exactly what got four real invoices rejected - and NO validator catches it,
 * because neither EN 16931 nor PDF/A has an opinion about what the picture contains.
 *
 * The invoice below sets EVERY optional field to a distinctive marker. Anything deliberately left
 * off the page belongs in `NOT_PRINTED` with a reason - never silently.
 */

/** Deliberately absent from the page - each needs a reason, or it is a bug, not a decision. */
const NOT_PRINTED: Record<string, string> = {
  "MARK-EXEMPTCODE":
    "BT-121 is a code-list id (VATEX-EU-AE) for machines; the human text BT-120 is printed",
  "MARK-SELLEREADDR":
    "BT-34 is a Peppol routing address, not correspondence - the contact email is printed",
  "MARK-BUYEREADDR": "BT-49, same reason as BT-34",
  "MARK-PROCESS": "BT-23 names the business process for routing software, not for a reader",
};

/** Factur-X's own details of a term, which EN 16931's UBL binding has no element for. */
const NOT_IN_UBL: Record<string, string> = {
  "MARK-PROJECTNAME": "BT-11-0: UBL's ProjectReference holds the id only",
  "MARK-SELLERDEPT": "BT-41-0: UBL's Contact has no department",
  "MARK-BUYERDEPT": "BT-56-0: UBL's Contact has no department",
};

describe("every field that reaches the XML reaches the paper", () => {
  let text = "";
  beforeAll(async () => {
    text = (
      await printedText(
        defaultInvoiceTemplate(
          maximal,
          computeInvoice(maximal),
          resolveLabels("de"),
          makeFormatters("de", "EUR"),
        ),
      )
    ).join("\n");
  });

  const markers = JSON.stringify(maximal).match(/MARK-[A-Z0-9]+/g) ?? [];
  const expected = [...new Set(markers)].filter((m) => !(m in NOT_PRINTED));

  it("sets enough markers to be a real check", () => {
    expect(expected.length).toBeGreaterThan(30);
  });

  it.each(expected)("prints %s", (marker) => {
    expect(text).toContain(marker);
  });

  it("prints the price base quantity, or the arithmetic reads as wrong", () => {
    // 3 x 250 per 10 units = 75, not 750. Without the base quantity the line looks miscalculated.
    expect(text).toMatch(/10/);
  });

  it("keeps the deliberate omissions deliberate", () => {
    for (const [marker, reason] of Object.entries(NOT_PRINTED)) {
      expect(reason.length, `${marker} needs a reason`).toBeGreaterThan(20);
    }
  });
});

describe.each([
  ["CII", toCII],
  ["UBL", toUBL],
])("every field that reaches the paper reaches the %s", (_syntax, generate) => {
  // The mirror of the block above, and it was missing: BT-83 and BT-33 were PRINTED for weeks while
  // the CII carried neither. Running it over BOTH generators is the second half of the lesson - the
  // first fixes went into cii.ts alone, and UBL quietly kept three of the same holes.
  const xml = generate(maximal, computeInvoice(maximal), "en16931");
  const markers = [...new Set(JSON.stringify(maximal).match(/MARK-[A-Z0-9]+/g) ?? [])].filter(
    (m) => _syntax === "CII" || !(m in NOT_IN_UBL),
  );

  it.each(markers)("emits %s", (marker) => {
    expect(xml).toContain(marker);
  });
});

describe("the identifiers a zero-VAT category demands", () => {
  // The wording comes from the vendored schematron, not from memory - and the ALTERNATIVES matter.
  // BR-AE-02/03/04 accept the seller's tax number and the buyer's legal registration id; BR-IC-02
  // does not. Getting that wrong in a check that THROWS would reject perfectly valid invoices.
  const bare = (category: "AE" | "K") =>
    ({
      ...maximal,
      seller: { ...maximal.seller, vatId: undefined, taxNumber: undefined },
      buyer: { ...maximal.buyer, vatId: undefined, legalRegistration: undefined },
      allowancesCharges: undefined,
      vatExemptionReasons: { [category]: { text: "Grund" } },
      lines: [{ name: "Leistung", quantity: 1, unit: "C62", netUnitPrice: 100, vat: { category } }],
    }) as Invoice;

  describe("reverse charge (AE)", () => {
    it("names both sides when neither has any identifier", () => {
      const problems = en16931Problems(bare("AE")).join(" ");
      expect(problems).toMatch(/seller identifier.*BT-31.*BT-32/);
      expect(problems).toMatch(/buyer identifier.*BT-48.*BT-47/);
    });

    it("accepts the seller's TAX NUMBER instead of a VAT id", () => {
      const invoice = bare("AE");
      const ok = {
        ...invoice,
        seller: { ...invoice.seller, taxNumber: "147/815/12345" },
        buyer: { ...invoice.buyer, vatId: "ATU12345678" },
      };
      expect(en16931Problems(ok)).toEqual([]);
    });

    it("accepts the buyer's LEGAL REGISTRATION ID instead of a VAT id", () => {
      const invoice = bare("AE");
      const ok = {
        ...invoice,
        seller: { ...invoice.seller, vatId: "DE123456789" },
        buyer: { ...invoice.buyer, legalRegistration: { id: "FN 123456a" } },
      };
      expect(en16931Problems(ok)).toEqual([]);
    });
  });

  describe("intra-community supply (K) is stricter", () => {
    it("will not take a legal registration id for the buyer", () => {
      const invoice = bare("K");
      const notEnough = {
        ...invoice,
        seller: { ...invoice.seller, vatId: "DE123456789" },
        buyer: { ...invoice.buyer, legalRegistration: { id: "FN 123456a" } },
      };
      expect(en16931Problems(notEnough).join(" ")).toMatch(/buyer VAT ID.*BT-48/);
    });

    it("will not take a tax number for the seller", () => {
      const invoice = bare("K");
      const notEnough = {
        ...invoice,
        seller: { ...invoice.seller, taxNumber: "147/815/12345" },
        buyer: { ...invoice.buyer, vatId: "ATU12345678" },
      };
      expect(en16931Problems(notEnough).join(" ")).toMatch(/seller VAT ID.*BT-31/);
    });

    it("is satisfied by both VAT ids", () => {
      const invoice = bare("K");
      const ok = {
        ...invoice,
        seller: { ...invoice.seller, vatId: "DE123456789" },
        buyer: { ...invoice.buyer, vatId: "ATU12345678" },
      };
      expect(en16931Problems(ok)).toEqual([]);
    });
  });

  describe("a category that appears ONLY on a document allowance or charge", () => {
    // BR-AE-03 / BR-AE-04 exist precisely for this: the category never touches a line, but it forms
    // its own BG-23 group and the rule applies to it. Reading `invoice.lines` alone would miss it.
    const onlyOnAdjustment = (isCharge: boolean): Invoice => ({
      ...maximal,
      seller: { ...maximal.seller, vatId: undefined, taxNumber: undefined },
      buyer: { ...maximal.buyer, vatId: undefined, legalRegistration: undefined },
      vatExemptionReasons: { AE: { text: "Reverse charge" } },
      lines: [
        {
          name: "Leistung",
          quantity: 1,
          unit: "C62",
          netUnitPrice: 100,
          vat: { category: "S", ratePercent: 19 },
        },
      ],
      allowancesCharges: [{ isCharge, amount: 10, vat: { category: "AE" }, reason: "Grund" }],
    });

    it.each([false, true])("is caught (isCharge=%s)", (isCharge) => {
      expect(en16931Problems(onlyOnAdjustment(isCharge)).join(" ")).toMatch(
        /Reverse charge \(AE\)/,
      );
    });

    it("also demands its exemption reason", () => {
      const noReason = { ...onlyOnAdjustment(false), vatExemptionReasons: undefined };
      expect(en16931Problems(noReason).join(" ")).toMatch(/Category AE needs an exemption reason/);
    });
  });

  it("says nothing for an ordinary taxed invoice", () => {
    const plain: Invoice = {
      ...maximal,
      allowancesCharges: undefined,
      vatExemptionReasons: undefined,
      buyer: { ...maximal.buyer, vatId: undefined, legalRegistration: undefined },
      lines: [
        {
          name: "L",
          quantity: 1,
          unit: "C62",
          netUnitPrice: 100,
          vat: { category: "S", ratePercent: 19 },
        },
      ],
    };
    expect(en16931Problems(plain)).toEqual([]);
  });

  it("refuses to render, rather than emitting a file that will be rejected", async () => {
    await expect(renderZugferd(bare("AE"))).rejects.toThrow(/BT-48/);
  });
});

describe("a credit note must not call itself an invoice", () => {
  // BT-3 reaches the XML either way; the PAPER used to say "Rechnung" regardless. A document that
  // names itself wrong is not a cosmetic problem - §14 Abs. 4 Nr. 10 UStG is about what it is called.
  const titleOf = async (invoice: Invoice, locale: "de" | "en" = "de") =>
    (
      await printedText(
        defaultInvoiceTemplate(
          invoice,
          computeInvoice(invoice),
          resolveLabels(locale),
          makeFormatters(locale, invoice.currency),
        ),
        // the bare number also appears in the information block - the TITLE is the one that prefixes it
      )
    ).find((t) => t !== invoice.number && t.endsWith(invoice.number));

  it("says Gutschrift for type 381", async () => {
    expect(await titleOf({ ...maximal, type: 381 })).toMatch(/^Gutschrift /);
  });

  it("still says Rechnung for type 380 and for no type at all", async () => {
    expect(await titleOf({ ...maximal, type: 380 })).toMatch(/^Rechnung /);
    expect(await titleOf({ ...maximal, type: undefined })).toMatch(/^Rechnung /);
  });

  it("follows the locale", async () => {
    expect(await titleOf({ ...maximal, type: 381 }, "en")).toMatch(/^Credit note /);
  });
});

describe("a category that charges no VAT has to say why", () => {
  // Without this we emitted a file the official validator rejects (BR-AE-10 and its siblings), with
  // no warning at all. Verified against the vendored KoSIT/EN 16931 schematron.
  const withCategory = (category: "E" | "AE" | "K" | "G" | "O" | "S" | "Z"): Invoice => ({
    ...maximal,
    vatExemptionReasons: undefined,
    lines: [
      {
        name: "Leistung",
        quantity: 1,
        unit: "C62",
        netUnitPrice: 100,
        vat: category === "S" ? { category, ratePercent: 19 } : { category },
      },
    ],
  });

  it.each(["E", "AE", "K", "G", "O"] as const)("demands a reason for %s", (category) => {
    expect(en16931Problems(withCategory(category)).join(" ")).toMatch(
      new RegExp(`Category ${category} needs an exemption reason`),
    );
  });

  it.each(["S", "Z"] as const)("demands nothing for %s, which is taxed", (category) => {
    expect(en16931Problems(withCategory(category))).toEqual([]);
  });

  it("is satisfied by the text alone", () => {
    const ok = { ...withCategory("E"), vatExemptionReasons: { E: { text: "§4 Nr. 21 UStG" } } };
    expect(en16931Problems(ok)).toEqual([]);
  });

  it("is satisfied by the code alone", () => {
    const ok = { ...withCategory("E"), vatExemptionReasons: { E: { code: "VATEX-EU-132" } } };
    expect(en16931Problems(ok)).toEqual([]);
  });

  it("refuses to render one, rather than emitting a file the validator rejects", async () => {
    await expect(renderZugferd(withCategory("AE"))).rejects.toThrow(/BT-120/);
  });
});

describe("every sheet names its own invoice", () => {
  // Separate the pages - scanning, filing - and page two carries the totals, the VAT breakdown and
  // the bank details with nothing to attach them to. The footer is a page band, so the title repeats
  // on every physical page; that it is DRAWN there is measured on the rendered PDF, since a footer
  // built by a PageBuilder does not exist until layout runs.
  //
  // What is pinned here is the string itself, which the heading and the footer share by construction.
  it("names the document by its type", () => {
    expect(documentTitle(maximal, resolveLabels("de"))).toBe(`Rechnung ${maximal.number}`);
    expect(documentTitle({ ...maximal, type: 381 }, resolveLabels("de"))).toBe(
      `Gutschrift ${maximal.number}`,
    );
    expect(documentTitle({ ...maximal, type: undefined }, resolveLabels("de"))).toBe(
      `Rechnung ${maximal.number}`,
    );
  });

  it("follows the locale", () => {
    expect(documentTitle({ ...maximal, type: 381 }, resolveLabels("en"))).toBe(
      `Credit note ${maximal.number}`,
    );
    expect(documentTitle({ ...maximal, type: 381 }, resolveLabels("fr"))).toBe(
      `Avoir ${maximal.number}`,
    );
  });
});

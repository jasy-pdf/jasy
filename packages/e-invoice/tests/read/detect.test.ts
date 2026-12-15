import { describe, it, expect } from "vitest";
import { detect, profileOf } from "../../src/read/detect.ts";
import { NotAnInvoiceError, UnsupportedInvoiceError } from "../../src/read/errors.ts";
import { parseXmlDocument } from "../../src/read/xml.ts";
import type { ReadWarning } from "../../src/read/warnings.ts";

const cii = (id: string) =>
  `<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"><rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${id}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext></rsm:CrossIndustryInvoice>`;

const ubl = (root: "Invoice" | "CreditNote", id: string) =>
  `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:CustomizationID>${id}</cbc:CustomizationID></${root}>`;

const run = (xml: string, conformanceLevel?: string) => {
  const warnings: ReadWarning[] = [];
  const found = detect(
    parseXmlDocument(xml),
    conformanceLevel ? { conformanceLevel } : undefined,
    warnings,
  );
  return { ...found, warnings };
};

describe("profileOf - BT-24 read by its structure", () => {
  const cases: [string, string, string?][] = [
    ["urn:factur-x.eu:1p0:minimum", "minimum"],
    ["urn:factur-x.eu:1p0:basicwl", "basic-wl"],
    ["urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic", "basic"],
    ["urn:cen.eu:en16931:2017", "en16931"],
    ["urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended", "extended"],
    // ZUGFeRD 2.0 named its profiles under its own domain
    ["urn:zugferd.de:2p0:minimum", "minimum"],
    ["urn:cen.eu:en16931:2017#conformant#urn:zugferd.de:2p0:extended", "extended"],
    ["urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0", "xrechnung", "3.0"],
    // a version that does not exist yet is still XRechnung
    ["urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.1", "xrechnung", "3.1"],
    [
      "urn:cen.eu:en16931:2017#compliant#urn:xoev-de:kosit:standard:xrechnung_1.2",
      "xrechnung",
      "1.2",
    ],
    [
      "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_3.0",
      "xrechnung-extension",
      "3.0",
    ],
    ["urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0", "peppol", "3.0"],
    ["urn:cen.eu:en16931:2017#compliant#urn:example:cius", "unknown"],
    ["", "unknown"],
  ];
  for (const [spec, profile, version] of cases) {
    it(`${spec || "(empty)"} -> ${profile}${version ? ` ${version}` : ""}`, () => {
      expect(profileOf(spec)).toEqual(version ? { profile, version } : { profile });
    });
  }
});

describe("detect", () => {
  it("reads CII, with the whitespace some producers put around BT-24", () => {
    const found = run(cii("  urn:factur-x.eu:1p0:minimum \n"));
    expect([found.syntax, found.document, found.profile, found.specification]).toEqual([
      "cii",
      "invoice",
      "minimum",
      "urn:factur-x.eu:1p0:minimum",
    ]);
    expect(found.warnings).toEqual([]);
  });

  it("tells a UBL invoice from a UBL credit note", () => {
    const peppol = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";
    expect(run(ubl("Invoice", peppol)).document).toBe("invoice");
    const credit = run(ubl("CreditNote", peppol));
    expect([credit.syntax, credit.document, credit.profile]).toEqual([
      "ubl",
      "credit-note",
      "peppol",
    ]);
  });

  it("warns, does not throw, when BT-24 is unknown or missing", () => {
    const found = run(cii("urn:example:something"));
    expect(found.profile).toBe("unknown");
    expect(found.warnings.map((w) => w.code)).toEqual(["profile-unknown"]);
    expect(found.warnings[0]!.path).toContain("GuidelineSpecifiedDocumentContextParameter");
  });

  it("warns when the PDF's conformance level names another profile than the XML", () => {
    expect(run(cii("urn:cen.eu:en16931:2017"), "EN 16931").warnings).toEqual([]);
    expect(run(cii("urn:cen.eu:en16931:2017"), "COMFORT").warnings).toEqual([]);
    expect(run(cii("urn:cen.eu:en16931:2017"), "EXTENDED").warnings.map((w) => w.code)).toEqual([
      "profile-mismatch",
    ]);
  });

  it("refuses ZUGFeRD 1.0 by name", () => {
    const v1 = `<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"/>`;
    expect(() => run(v1)).toThrow(UnsupportedInvoiceError);
    expect(() => run(v1)).toThrow(/ZUGFeRD 1\.0/);
  });

  it("refuses an XML that is no invoice, naming its root", () => {
    expect(() =>
      run(`<Order xmlns="urn:oasis:names:specification:ubl:schema:xsd:Order-2"/>`),
    ).toThrow(NotAnInvoiceError);
    expect(() => run(`<svg xmlns="http://www.w3.org/2000/svg"/>`)).toThrow(/svg/);
  });
});

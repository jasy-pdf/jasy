import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { profileFor, validateInvoiceXml, type ValidationProfile } from "../src/core/validate.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/facturx/${name}.xml`, import.meta.url), "utf-8");

// Minimum and Basic WL hold no lines, an Extended group line holds the sum of its details: EN 16931's
// rules call all three invalid. Each is checked by the Factur-X rules of its own profile.
describe("Factur-X profiles EN 16931 does not fit", () => {
  it("picks the profile's own rules for a CII file", () => {
    const cii = (profile: "minimum" | "basic-wl" | "extended") =>
      profileFor({ syntax: "CII", profile, guideline: null });
    expect(cii("minimum")).toBe("facturx-minimum");
    expect(cii("basic-wl")).toBe("facturx-basic-wl");
    expect(cii("extended")).toBe("facturx-extended");
    expect(profileFor({ syntax: "CII", profile: "basic", guideline: null })).toBe("en16931-cii");
  });

  it.each<[string, ValidationProfile]>([
    ["minimum", "facturx-minimum"],
    ["basic-wl", "facturx-basic-wl"],
    ["extended-group-lines", "facturx-extended"],
  ])("%s is valid under its own rules", (name, profile) => {
    const report = validateInvoiceXml(fixture(name), profile);
    expect(report.errors).toEqual([]);
    expect(report.valid).toBe(true);
  });

  it("an Extended file that counts its group line twice is invalid", () => {
    const xml = fixture("extended-group-lines");
    const twice = xml.replace(
      "<ram:LineTotalAmount>80.00</ram:LineTotalAmount>\n        <ram:TaxBasisTotalAmount>",
      "<ram:LineTotalAmount>160.00</ram:LineTotalAmount>\n        <ram:TaxBasisTotalAmount>",
    );
    expect(twice).not.toBe(xml);
    const report = validateInvoiceXml(twice, "facturx-extended");
    expect(report.valid).toBe(false);
    const rule = report.errors.find((e) => e.id === "BR-FXEXT-CO-10");
    // The message as a reader writes it, not as SVRL escapes it.
    expect(rule?.text).toContain("(BT-131))<= 0,01");
  });

  // The rules read their code lists from a file of their own; compiled, the list travels inside.
  it("an Extended file with a currency no code list holds is invalid", () => {
    const xml = fixture("extended-group-lines");
    const wrong = xml.replace(
      "<ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>",
      "<ram:InvoiceCurrencyCode>EUX</ram:InvoiceCurrencyCode>",
    );
    expect(wrong).not.toBe(xml);
    const report = validateInvoiceXml(wrong, "facturx-extended");
    expect(report.errors.map((e) => e.text)).toContain(
      "Value of 'ram:InvoiceCurrencyCode' is not allowed.",
    );
  });

  it("a Minimum file without the seller's name is invalid", () => {
    const xml = fixture("minimum");
    const wrong = xml.replace("<ram:Name>Example Supplies GmbH</ram:Name>", "");
    expect(wrong).not.toBe(xml);
    const report = validateInvoiceXml(wrong, "facturx-minimum");
    expect(report.errors.map((e) => e.id)).toContain("BR-06");
  });
});

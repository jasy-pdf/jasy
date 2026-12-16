import { describe, it, expect } from "vitest";
import { readCii } from "../../src/read/cii.ts";
import type { ReadWarning } from "../../src/read/warnings.ts";
import { parseXmlDocument } from "../../src/read/xml.ts";
import { readInvoice } from "../../src/read/read-invoice.ts";
import { toCII } from "../../src/cii.ts";
import { computeInvoice } from "../../src/compute.ts";
import { hardInvoice } from "../support/hard-numbers.ts";
import { extendedCii } from "../support/extended.ts";
import type { Invoice } from "../../src/invoice.ts";

/** A CII invoice around the given blocks; each block lands in its place of the header. */
function cii(parts: {
  doc?: string;
  lines?: string;
  agreement?: string;
  delivery?: string;
  settlement?: string;
}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"
  xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>R-1</ram:ID><ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">20270410</udt:DateTimeString></ram:IssueDateTime>${parts.doc ?? ""}</rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>${parts.lines ?? ""}
    <ram:ApplicableHeaderTradeAgreement>${parts.agreement ?? ""}</ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>${parts.delivery ?? ""}</ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${parts.settlement ?? ""}</ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;
}

function read(xml: string) {
  const warnings: ReadWarning[] = [];
  const result = readCii(parseXmlDocument(xml), warnings);
  return { ...result, warnings, codes: warnings.map((w) => w.code) };
}

const line = (inner: string) =>
  `<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct><ram:Name>Item</ram:Name></ram:SpecifiedTradeProduct>${inner}</ram:IncludedSupplyChainTradeLineItem>`;

describe("readCii", () => {
  it("reads the header, a date in format 102 and the type as a number", () => {
    const { invoice, warnings } = read(cii({}));
    expect(invoice.number).toBe("R-1");
    expect(invoice.type).toBe(380);
    expect(invoice.issueDate).toBe("2027-04-10");
    expect(invoice.currency).toBe("EUR");
    expect(warnings).toEqual([]);
  });

  it("tells the VAT id from the tax number by schemeID", () => {
    const { invoice } = read(
      cii({
        agreement: `<ram:SellerTradeParty><ram:Name>S</ram:Name>
          <ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">201/113/40209</ram:ID></ram:SpecifiedTaxRegistration>
          <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>`,
      }),
    );
    expect(invoice.seller.vatId).toBe("DE123456789");
    expect(invoice.seller.taxNumber).toBe("201/113/40209");
  });

  it("keeps a tax registration with an unknown scheme in extras", () => {
    const { invoice, extras } = read(
      cii({
        agreement: `<ram:SellerTradeParty><ram:SpecifiedTaxRegistration><ram:ID schemeID="XX">1</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>`,
      }),
    );
    expect(invoice.seller?.vatId).toBeUndefined();
    expect(extras.map((e) => e.value)).toContain("1");
  });

  it("puts the id without a scheme and the GlobalIDs into one list", () => {
    const { invoice } = read(
      cii({
        agreement: `<ram:SellerTradeParty><ram:ID>88888</ram:ID><ram:GlobalID schemeID="0088">4000000000006</ram:GlobalID><ram:GlobalID schemeID="0060">123</ram:GlobalID></ram:SellerTradeParty>`,
      }),
    );
    expect(invoice.seller.identifiers).toEqual([
      { id: "88888" },
      { id: "4000000000006", scheme: "0088" },
      { id: "123", scheme: "0060" },
    ]);
  });

  it("tells BT-110 from BT-111 by currencyID", () => {
    const { invoice, warnings } = read(
      cii({
        settlement: `<ram:TaxCurrencyCode>CHF</ram:TaxCurrencyCode><ram:SpecifiedTradeSettlementHeaderMonetarySummation>
          <ram:TaxTotalAmount currencyID="EUR">19.00</ram:TaxTotalAmount><ram:TaxTotalAmount currencyID="CHF">18.20</ram:TaxTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>`,
      }),
    );
    expect(invoice.totals?.taxTotal).toBe(19);
    expect(invoice.taxTotalInTaxCurrency).toBe(18.2);
    expect(warnings).toEqual([]);
  });

  it("reports an amount in a foreign currency", () => {
    const { codes, extras } = read(
      cii({
        settlement: `<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount currencyID="USD">5</ram:LineTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>`,
      }),
    );
    expect(codes).toContain("invalid-value");
    expect(extras.map((e) => e.value)).toContain("USD");
  });

  it("sorts additional documents by type code: 916, 50, 130, and reports any other", () => {
    const doc = (code: string, id: string, extra = "") =>
      `<ram:AdditionalReferencedDocument><ram:IssuerAssignedID>${id}</ram:IssuerAssignedID><ram:TypeCode>${code}</ram:TypeCode>${extra}</ram:AdditionalReferencedDocument>`;
    const { invoice, codes, extras } = read(
      cii({
        agreement:
          doc("916", "TS-1", "<ram:Name>Timesheet</ram:Name>") +
          doc("50", "LOT-7") +
          doc("130", "M-55", "<ram:ReferenceTypeCode>AWV</ram:ReferenceTypeCode>") +
          doc("999", "WHAT"),
      }),
    );
    expect(invoice.supportingDocuments).toEqual([{ id: "TS-1", name: "Timesheet" }]);
    expect(invoice.tenders).toEqual([{ id: "LOT-7" }]);
    expect(invoice.invoicedObjects).toEqual([{ id: "M-55", scheme: "AWV" }]);
    expect(codes).toContain("invalid-value");
    expect(extras.map((e) => e.value)).toContain("WHAT");
  });

  it("reads a price discount's indicator into isCharge", () => {
    const { invoice } = read(
      cii({
        lines:
          line(`<ram:SpecifiedLineTradeAgreement><ram:GrossPriceProductTradePrice><ram:ChargeAmount>10</ram:ChargeAmount>
          <ram:AppliedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>1</ram:ActualAmount></ram:AppliedTradeAllowanceCharge>
          </ram:GrossPriceProductTradePrice><ram:NetPriceProductTradePrice><ram:ChargeAmount>9</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>`),
      }),
    );
    expect(invoice.lines[0]!.grossPrice).toEqual({
      amount: 10,
      allowancesCharges: [{ isCharge: false, amount: 1 }],
    });
    expect(invoice.lines[0]!.netUnitPrice).toBe(9);
  });

  it("reads a second net price and a second line tax into the Extended lists", () => {
    const { invoice } = read(
      cii({
        lines: line(`<ram:SpecifiedLineTradeAgreement>
            <ram:NetPriceProductTradePrice><ram:ChargeAmount>9</ram:ChargeAmount></ram:NetPriceProductTradePrice>
            <ram:NetPriceProductTradePrice><ram:ChargeAmount>8.5</ram:ChargeAmount><ram:TypeCode>AAB</ram:TypeCode></ram:NetPriceProductTradePrice>
          </ram:SpecifiedLineTradeAgreement><ram:SpecifiedLineTradeSettlement>
            <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax>
            <ram:ApplicableTradeTax><ram:CalculatedAmount>2.00</ram:CalculatedAmount><ram:TypeCode>INS</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode></ram:ApplicableTradeTax>
          </ram:SpecifiedLineTradeSettlement>`),
      }),
    );
    const item = invoice.lines[0]!;
    expect(item.netUnitPrice).toBe(9);
    expect(item.additionalPrices).toEqual([{ kind: "net", amount: 8.5, typeCode: "AAB" }]);
    expect(item.vat).toEqual({ category: "S", ratePercent: 19 });
    expect(item.otherTaxes).toEqual([{ amount: 2, typeCode: "INS", category: "S" }]);
  });

  it("keeps the exemption reason per category and reports two groups that disagree", () => {
    const group = (category: string, reason: string) =>
      `<ram:ApplicableTradeTax><ram:CalculatedAmount>0</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:ExemptionReason>${reason}</ram:ExemptionReason><ram:BasisAmount>10</ram:BasisAmount><ram:CategoryCode>${category}</ram:CategoryCode></ram:ApplicableTradeTax>`;
    const same = read(
      cii({ settlement: group("AE", "Reverse charge") + group("AE", "Reverse charge") }),
    );
    expect(same.invoice.vatExemptionReasons).toEqual({ AE: { text: "Reverse charge" } });
    expect(same.invoice.totals?.vatBreakdown).toHaveLength(2);
    expect(same.warnings).toEqual([]);

    const differ = read(
      cii({ settlement: group("AE", "Reverse charge") + group("AE", "Something else") }),
    );
    expect(differ.invoice.vatExemptionReasons).toEqual({ AE: { text: "Reverse charge" } });
    expect(differ.codes).toEqual(["vat-group-conflict", "extras"]);
  });

  it("reports a date that is no calendar day and keeps its text", () => {
    const { invoice, codes, extras } = read(
      cii({
        delivery: `<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">20270231</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>`,
      }),
    );
    expect(invoice.delivery?.date).toBeUndefined();
    expect(codes).toContain("invalid-value");
    expect(extras.map((e) => e.value)).toContain("20270231");
  });

  it("keeps the first of a term given twice and reports the second", () => {
    const { invoice, codes } = read(
      cii({
        agreement:
          "<ram:BuyerReference>A</ram:BuyerReference><ram:BuyerReference>B</ram:BuyerReference>",
      }),
    );
    expect(invoice.buyerReference).toBe("A");
    expect(codes).toEqual(["duplicate-term", "extras"]);
  });

  it("keeps an element no standard defines, with its path and line", () => {
    const { extras, codes } = read(cii({ agreement: "<ram:Unheard>x</ram:Unheard>" }));
    expect(extras).toEqual([
      {
        path: "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeAgreement/ram:Unheard",
        value: "x",
        line: 10,
      },
    ]);
    expect(codes).toEqual(["extras"]);
  });
});

describe("an amount in a currency the invoice does not use", () => {
  it("stays out of the totals and is kept in extras", async () => {
    const clean = toCII(hardInvoice, computeInvoice(hardInvoice));
    const xml = clean.replace(
      "<ram:TaxTotalAmount ",
      `<ram:TaxTotalAmount currencyID="USD">999.99</ram:TaxTotalAmount><ram:TaxTotalAmount `,
    );
    expect(xml).not.toBe(clean);
    const read = await readInvoice(xml);
    expect(read.invoice.totals?.taxTotal).toBe((await readInvoice(clean)).invoice.totals?.taxTotal);
    expect(read.extras.map((e) => e.value)).toEqual(expect.arrayContaining(["USD", "999.99"]));
  });
});

describe("a further price, beyond the one EN 16931 knows", () => {
  it("consumes the fixed tax type below its allowance, as on the first price", async () => {
    const line = hardInvoice.lines[0]!;
    const invoice: Invoice = {
      ...hardInvoice,
      allowancesCharges: [],
      lines: [
        {
          ...line,
          netUnitPrice: 10,
          grossPrice: { amount: 12 },
          additionalPrices: [
            { kind: "gross", amount: 13, allowancesCharges: [{ isCharge: false, amount: 3 }] },
          ],
        },
      ],
    };
    const clean = extendedCii(invoice);
    const at = clean.lastIndexOf("</ram:AppliedTradeAllowanceCharge>");
    const xml = `${clean.slice(0, at)}<ram:CategoryTradeTax><ram:TypeCode>VAT</ram:TypeCode></ram:CategoryTradeTax>${clean.slice(at)}`;
    expect(clean.lastIndexOf("<ram:GrossPriceProductTradePrice>")).toBeLessThan(at);
    const read = await readInvoice(xml);
    expect(read.extras).toEqual([]);
    expect(read.invoice.lines[0]?.additionalPrices?.[0]?.amount).toBe(13);
  });
});

describe("an amount in a foreign currency, with more than its currency", () => {
  it("keeps every attribute, the first and the last", async () => {
    const xml = toCII(hardInvoice, computeInvoice(hardInvoice)).replace(
      /<ram:GrandTotalAmount>/,
      `<ram:GrandTotalAmount currencyID="USD" audit="source">`,
    );
    const read = await readInvoice(xml);
    expect(read.extras.map((e) => e.value)).toEqual(expect.arrayContaining(["USD", "source"]));
    expect(read.invoice.totals?.grandTotal).toBeUndefined();
  });
});

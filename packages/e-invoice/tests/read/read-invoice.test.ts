import { describe, it, expect } from "vitest";
import { readInvoice } from "../../src/read/read-invoice.ts";

const MINIMUM = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:factur-x.eu:1p0:minimum</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>R-1</ram:ID><ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">20270410</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty><ram:Name>Seller GmbH</ram:Name><ram:PostalTradeAddress><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Buyer AG</ram:Name></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
    <ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode></ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

describe("readInvoice", () => {
  it("reads a Minimum invoice and names each group EN 16931 requires and the file lacks", async () => {
    const read = await readInvoice(MINIMUM);
    expect(read).toMatchObject({ syntax: "cii", profile: "minimum", container: "xml" });
    expect(read.invoice.lines).toEqual([]);
    expect(read.invoice.buyer.name).toBe("Buyer AG");
    expect(read.warnings.map((w) => [w.code, w.path])).toEqual([
      ["missing-term", "lines"],
      ["missing-term", "buyer.address"],
    ]);
    expect(read.warnings[0]?.message).toContain("(BG-25 INVOICE LINE)");
    expect(read.warnings[1]?.message).toContain("(BG-8 BUYER POSTAL ADDRESS)");
  });

  it("refuses what is no invoice", async () => {
    await expect(readInvoice("<html/>")).rejects.toThrow();
  });
});

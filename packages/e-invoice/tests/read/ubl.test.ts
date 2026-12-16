import { describe, it, expect } from "vitest";
import { readUbl } from "../../src/read/ubl.ts";
import type { ReadWarning } from "../../src/read/warnings.ts";
import { parseXmlDocument } from "../../src/read/xml.ts";
import { readInvoice } from "../../src/read/read-invoice.ts";
import { toUBL } from "../../src/ubl.ts";
import { computeInvoice } from "../../src/compute.ts";
import type { Invoice } from "../../src/invoice.ts";
import { hardInvoice } from "../support/hard-numbers.ts";

const NS = `xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"`;

/** A UBL invoice (or credit note) with `body` after the currency. */
function ubl(body: string, root = "Invoice") {
  const type = root === "Invoice" ? "InvoiceTypeCode" : "CreditNoteTypeCode";
  const code = root === "Invoice" ? 380 : 381;
  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" ${NS}>
<cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID><cbc:ID>R-1</cbc:ID><cbc:IssueDate>2027-04-10</cbc:IssueDate>
<cbc:${type}>${code}</cbc:${type}><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
${body}
</${root}>`;
}

function read(xml: string) {
  const warnings: ReadWarning[] = [];
  const result = readUbl(parseXmlDocument(xml), warnings);
  return { ...result, warnings, codes: warnings.map((w) => w.code) };
}

const seller = (inner: string) =>
  `<cac:AccountingSupplierParty><cac:Party>${inner}</cac:Party></cac:AccountingSupplierParty>`;

describe("readUbl", () => {
  it("reads the header with ISO dates", () => {
    const { invoice, warnings } = read(ubl(""));
    expect(invoice).toMatchObject({
      number: "R-1",
      issueDate: "2027-04-10",
      type: 380,
      currency: "EUR",
    });
    expect(warnings).toEqual([]);
  });

  it("reads a credit note into the same fields", () => {
    const { invoice } = read(
      ubl(
        `<cac:CreditNoteLine><cbc:ID>1</cbc:ID><cbc:CreditedQuantity unitCode="H87">2</cbc:CreditedQuantity><cac:Item><cbc:Name>Item</cbc:Name></cac:Item></cac:CreditNoteLine>`,
        "CreditNote",
      ),
    );
    expect(invoice.type).toBe(381);
    expect(invoice.lines[0]).toMatchObject({ id: "1", name: "Item", quantity: 2, unit: "H87" });
  });

  it("tells the VAT id from the tax number by the tax scheme", () => {
    const { invoice } = read(
      ubl(
        seller(`<cac:PartyTaxScheme><cbc:CompanyID>DE123456789</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
          <cac:PartyTaxScheme><cbc:CompanyID>201/113/40209</cbc:CompanyID><cac:TaxScheme><cbc:ID>FC</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`),
      ),
    );
    expect(invoice.seller.vatId).toBe("DE123456789");
    expect(invoice.seller.taxNumber).toBe("201/113/40209");
  });

  it("reads a SEPA scheme party id as the creditor id, any other as an identifier", () => {
    const { invoice } = read(
      ubl(
        seller(`<cac:PartyIdentification><cbc:ID schemeID="SEPA">DE98ZZZ09999999999</cbc:ID></cac:PartyIdentification>
          <cac:PartyIdentification><cbc:ID schemeID="0088">4000000000006</cbc:ID></cac:PartyIdentification>`),
      ),
    );
    expect(invoice.payment?.creditorId).toBe("DE98ZZZ09999999999");
    expect(invoice.seller.identifiers).toEqual([{ id: "4000000000006", scheme: "0088" }]);
  });

  it("tells an IBAN from a national account number by its shape", () => {
    const means = (id: string) =>
      `<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cbc:PaymentID>R-1</cbc:PaymentID><cac:PayeeFinancialAccount><cbc:ID>${id}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>`;
    const { invoice } = read(ubl(means("DE02120300000000202051") + means("1234567")));
    expect(invoice.payment?.means).toEqual([
      { code: "58", account: { iban: "DE02120300000000202051" } },
      { code: "58", account: { accountNumber: "1234567" } },
    ]);
    expect(invoice.payment?.reference).toBe("R-1");
  });

  it("reads a payment card with its network, which only UBL carries", () => {
    const { invoice, extras } = read(
      ubl(`<cac:PaymentMeans><cbc:PaymentMeansCode>54</cbc:PaymentMeansCode><cac:CardAccount>
        <cbc:PrimaryAccountNumberID>123456</cbc:PrimaryAccountNumberID><cbc:NetworkID>VISA</cbc:NetworkID><cbc:HolderName>Erika Muster</cbc:HolderName>
        </cac:CardAccount></cac:PaymentMeans>`),
    );
    expect(invoice.payment?.means).toEqual([
      { code: "54", card: { number: "123456", network: "VISA", holder: "Erika Muster" } },
    ]);
    expect(extras).toEqual([]);
  });

  it("reads the #CODE# prefix of a note as its subject code", () => {
    const { invoice } = read(ubl("<cbc:Note>#AAI#Thank you</cbc:Note><cbc:Note>Plain</cbc:Note>"));
    expect(invoice.notes).toEqual([{ subjectCode: "AAI", text: "Thank you" }, { text: "Plain" }]);
  });

  it("reads document type 130 as an invoiced object and 50 as the project", () => {
    const { invoice } = read(
      ubl(`<cac:AdditionalDocumentReference><cbc:ID schemeID="AWV">M-55</cbc:ID><cbc:DocumentTypeCode>130</cbc:DocumentTypeCode></cac:AdditionalDocumentReference>
        <cac:AdditionalDocumentReference><cbc:ID>TS-1</cbc:ID><cbc:DocumentDescription>Timesheet</cbc:DocumentDescription></cac:AdditionalDocumentReference>`),
    );
    expect(invoice.invoicedObjects).toEqual([{ id: "M-55", scheme: "AWV" }]);
    expect(invoice.supportingDocuments).toEqual([{ id: "TS-1", name: "Timesheet" }]);
  });

  it("tells BT-110 from BT-111 by currencyID and reports a foreign amount", () => {
    const { invoice, codes } = read(
      ubl(`<cbc:TaxCurrencyCode>CHF</cbc:TaxCurrencyCode>
        <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount></cac:TaxTotal>
        <cac:TaxTotal><cbc:TaxAmount currencyID="CHF">18.20</cbc:TaxAmount></cac:TaxTotal>
        <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="USD">5</cbc:LineExtensionAmount></cac:LegalMonetaryTotal>`),
    );
    expect(invoice.totals?.taxTotal).toBe(19);
    expect(invoice.taxTotalInTaxCurrency).toBe(18.2);
    expect(codes).toContain("invalid-value");
  });

  it("reads an XRechnung sub line as a line of its parent", () => {
    const { invoice } = read(
      ubl(`<cac:InvoiceLine><cbc:ID>1</cbc:ID><cac:Item><cbc:Name>Set</cbc:Name></cac:Item>
        <cac:SubInvoiceLine><cbc:ID>1.1</cbc:ID><cac:Item><cbc:Name>Part</cbc:Name></cac:Item></cac:SubInvoiceLine></cac:InvoiceLine>`),
    );
    expect(invoice.lines.map((l) => [l.id, l.name, l.parentId])).toEqual([
      ["1", "Set", undefined],
      ["1.1", "Part", "1"],
    ]);
  });

  it("keeps an element no standard defines in extras", () => {
    const { extras, codes } = read(ubl("<cbc:Unheard>x</cbc:Unheard>"));
    expect(extras.map((e) => [e.path, e.value])).toEqual([["/Invoice/cbc:Unheard", "x"]]);
    expect(codes).toEqual(["extras"]);
  });
});

describe("what a foreign file may do that we never wrote", () => {
  const line = hardInvoice.lines[0]!;

  it("keeps a tax total in a currency the invoice does not use out of the totals", async () => {
    const clean = toUBL(hardInvoice, computeInvoice(hardInvoice));
    const xml = clean.replace(
      "<cac:TaxTotal>",
      `<cac:TaxTotal><cbc:TaxAmount currencyID="USD">999.99</cbc:TaxAmount></cac:TaxTotal><cac:TaxTotal>`,
    );
    const read = await readInvoice(xml);
    const stated = (await readInvoice(clean)).invoice.totals?.taxTotal;
    expect(stated).toBeGreaterThan(0);
    expect(read.invoice.totals?.taxTotal).toBe(stated);
    expect(read.extras.map((e) => e.value)).toEqual(expect.arrayContaining(["USD", "999.99"]));
    expect(read.warnings.map((w) => w.code)).toContain("invalid-value");
  });

  it("matches a sub line to a parent id written with spaces", async () => {
    const invoice: Invoice = {
      ...hardInvoice,
      allowancesCharges: [],
      lines: [
        { ...line, id: "1" },
        { ...line, id: "2", parentId: "1" },
      ],
    };
    const xml = toUBL(invoice, computeInvoice(invoice), "xrechnung").replace(
      "<cac:InvoiceLine><cbc:ID>1</cbc:ID>",
      "<cac:InvoiceLine><cbc:ID> 1 </cbc:ID>",
    );
    const read = await readInvoice(xml);
    expect(read.invoice.lines[1]?.parentId).toBe(read.invoice.lines[0]?.id);
    expect(() => toUBL(read.invoice, computeInvoice(read.invoice), "xrechnung")).not.toThrow();
  });
});

describe("a number the model cannot hold exactly", () => {
  it("is kept as text with a warning, never rounded into the model", async () => {
    const clean = toUBL(hardInvoice, computeInvoice(hardInvoice));
    const price = /<cbc:PriceAmount currencyID="EUR">([^<]+)<\/cbc:PriceAmount>/.exec(clean)![1]!;
    const xml = clean.replace(
      `<cbc:PriceAmount currencyID="EUR">${price}</cbc:PriceAmount>`,
      `<cbc:PriceAmount currencyID="EUR">1.0000000000000001</cbc:PriceAmount>`,
    );
    const read = await readInvoice(xml);
    expect(read.invoice.lines[0]?.netUnitPrice).toBeUndefined();
    expect(read.extras.map((e) => e.value)).toContain("1.0000000000000001");
    expect(read.warnings.map((w) => w.message).join()).toMatch(/cannot be held exactly/);
  });

  it("reads every ordinary way of writing a decimal", async () => {
    for (const text of ["1.50", "+1.5", "1.", ".5", "0000.5"]) {
      const xml = toUBL(hardInvoice, computeInvoice(hardInvoice)).replace(
        /<cbc:PriceAmount currencyID="EUR">[^<]+<\/cbc:PriceAmount>/,
        `<cbc:PriceAmount currencyID="EUR">${text}</cbc:PriceAmount>`,
      );
      expect((await readInvoice(xml)).invoice.lines[0]?.netUnitPrice).toBe(Number(text));
    }
  });
});

describe("what a foreign producer adds", () => {
  it("keeps the own text of an unknown element that also has children", async () => {
    const xml = toUBL(hardInvoice, computeInvoice(hardInvoice)).replace(
      "</cbc:DocumentCurrencyCode>",
      `</cbc:DocumentCurrencyCode><x:Memo xmlns:x="urn:x">memo<x:Code>X</x:Code></x:Memo>`,
    );
    const values = (await readInvoice(xml)).extras.map((e) => e.value);
    expect(values).toEqual(expect.arrayContaining(["memo", "X"]));
  });

  it("gets a tab, a line feed and a CR in an attribute and in text back as written", async () => {
    const name = "rate\tsheet\n2.pdf";
    const invoice: Invoice = {
      ...hardInvoice,
      notes: [{ text: "a\r\nb" }],
      supportingDocuments: [
        {
          id: "A-1",
          file: { filename: name, mimeType: "application/pdf", content: new Uint8Array([1]) },
        },
      ],
    };
    const read = (await readInvoice(toUBL(invoice, computeInvoice(invoice)))).invoice;
    expect(read.supportingDocuments?.[0]?.file?.filename).toBe(name);
    expect(read.notes?.[0]?.text).toBe("a\r\nb");
  });
});

describe("a number no double can hold, however long", () => {
  it.each([
    ["400 digits", "9".repeat(400)],
    ["31 decimals", `1.${"1".repeat(31)}`],
  ])("keeps %s as text instead of failing the whole invoice", async (_what, text) => {
    const xml = toUBL(hardInvoice, computeInvoice(hardInvoice)).replace(
      /<cbc:PriceAmount currencyID="EUR">[^<]+<\/cbc:PriceAmount>/,
      `<cbc:PriceAmount currencyID="EUR">${text}</cbc:PriceAmount>`,
    );
    const read = await readInvoice(xml);
    expect(read.extras.map((e) => e.value)).toContain(text);
  });

  it("keeps every attribute of an amount in a foreign currency", async () => {
    const xml = toUBL(hardInvoice, computeInvoice(hardInvoice)).replace(
      /<cbc:PayableAmount currencyID="EUR">/,
      `<cbc:PayableAmount currencyID="USD" audit="source">`,
    );
    const read = await readInvoice(xml);
    expect(read.extras.map((e) => e.value)).toEqual(expect.arrayContaining(["source", "USD"]));
    expect(read.invoice.totals?.duePayable).toBeUndefined();
  });
});

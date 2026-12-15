import type { Invoice } from "../../src/invoice.ts";

/**
 * ONE invoice that sets EVERY optional field, shared by every test that needs a complete one.
 *
 * Every value is a distinctive `MARK-…` so a test can ask "did this reach the page / the XML".
 * There used to be a second fixture of this name in the order tests, missing six fields - which is
 * why `fixture-is-maximal.test.ts` now checks the claim instead of trusting the name.
 *
 * It deliberately sets the combinations that made real bugs visible: a payee (so PayeeTradeParty
 * collides with the currency code), BOTH a document allowance and a charge (so the totals order
 * collides), item identifiers of all three kinds, and a reverse-charge line (so the exemption
 * reason has a group to sit on).
 */
export const maximalInvoice: Invoice = {
  number: "RE-MARK-NUMBER",
  issueDate: "2026-08-25",
  type: 380,
  currency: "EUR",
  // A seller who invoices in EUR but accounts VAT in CHF - the real shape of BT-6/BT-111, and
  // the reason the CII schema allows TaxTotalAmount exactly twice.
  taxCurrency: "CHF", // BT-6
  taxTotalInTaxCurrency: 42.5, // BT-111
  // BT-7 and BT-8 exclude each other in the business rules (BR-CO-3); the schema takes both.
  taxPointDate: "2026-08-21",
  taxPointDateCode: "35", // BT-8 - UNTDID 2005, validated
  businessProcess: "MARK-PROCESS", // BT-23
  buyerReference: "MARK-BUYERREF",
  purchaseOrder: { id: "MARK-ORDERREF" },
  salesOrder: { id: "MARK-SALESORDER" }, // BT-14
  project: { id: "MARK-PROJECT", name: "MARK-PROJECTNAME" }, // BT-11
  tenders: [{ id: "MARK-TENDER" }], // BT-17
  invoicedObjects: [{ id: "MARK-OBJECT", scheme: "AAA" }], // BT-18, scheme UNTDID 1153
  buyerAccountingRefs: [{ id: "MARK-BUYERACCOUNT" }], // BT-19
  contract: { id: "MARK-CONTRACTREF" },
  // BG-24 - one with a real file, one with only a link, so both branches reach the XSD check.
  supportingDocuments: [
    {
      id: "MARK-DOCREF",
      name: "MARK-DOCDESC",
      file: {
        content: new TextEncoder().encode("Stunden;8\n"),
        mimeType: "text/csv",
        filename: "MARK-DOCFILE.csv",
      },
    },
    { id: "MARK-DOCREF2", url: "https://example.invalid/MARK-DOCURL.pdf" },
  ],
  // BG-3 - two of them, one with a date and one without, so both shapes reach the XSD check.
  precedingInvoices: [{ id: "MARK-PRECEDING", issueDate: "2026-06-30" }, { id: "MARK-PRECEDING2" }],
  // BT-21 - a real UNCL 4451 code, not a marker: it is validated
  notes: [{ text: "MARK-DOCNOTE", subjectCode: "AAI" }],
  seller: {
    name: "MARK-SELLERNAME",
    // BT-29 - one without a scheme (ram:ID) and one with (ram:GlobalID, ISO 6523)
    identifiers: [{ id: "MARK-SELLERID" }, { id: "MARK-SELLERGLN", scheme: "0088" }],
    tradingName: "MARK-SELLERTRADING",
    vatId: "MARK-SELLERVAT",
    taxNumber: "MARK-SELLERTAXNO",
    legalRegistration: { id: "MARK-SELLERREG", scheme: "0088" },
    description: "MARK-SELLERLEGAL", // BT-33
    electronicAddress: { id: "MARK-SELLEREADDR", scheme: "EM" },
    address: {
      line1: "MARK-SELLERLINE1",
      line2: "MARK-SELLERLINE2",
      line3: "MARK-SELLERLINE3",
      city: "MARK-SELLERCITY",
      postCode: "11111",
      subdivision: "MARK-SELLERSUB",
      country: "DE",
    },
    contacts: [
      {
        name: "MARK-SELLERCONTACT",
        department: "MARK-SELLERDEPT",
        phone: "MARK-SELLERPHONE",
        email: "MARK-SELLERMAIL",
      },
    ],
  },
  buyer: {
    name: "MARK-BUYERNAME",
    identifiers: [{ id: "MARK-BUYERID", scheme: "0088" }], // BT-46
    tradingName: "MARK-BUYERTRADING",
    vatId: "MARK-BUYERVAT",
    legalRegistration: { id: "MARK-BUYERREG", scheme: "0088" },
    electronicAddress: { id: "MARK-BUYEREADDR", scheme: "EM" },
    address: {
      line1: "MARK-BUYERLINE1",
      line2: "MARK-BUYERLINE2",
      line3: "MARK-BUYERLINE3",
      city: "MARK-BUYERCITY",
      postCode: "22222",
      subdivision: "MARK-BUYERSUB",
      country: "DE",
    },
    contacts: [
      {
        name: "MARK-BUYERCONTACT",
        department: "MARK-BUYERDEPT",
        phone: "MARK-BUYERPHONE",
        email: "MARK-BUYERMAIL",
      },
    ],
  },
  delivery: {
    date: "2026-08-20",
    shipTo: {
      identifiers: [{ id: "MARK-DELIVERYLOC", scheme: "0088" }], // BT-71
      name: "MARK-DELIVERYTO",
      address: {
        line1: "MARK-DELIVERYLINE1",
        line2: "MARK-DELIVERYLINE2",
        line3: "MARK-DELIVERYLINE3",
        city: "MARK-DELIVERYCITY",
        postCode: "33333",
        subdivision: "MARK-DELIVERYSUB",
        country: "DE",
      },
    },
    despatchAdvice: { id: "MARK-DESPATCH" }, // BT-16
    receivingAdvice: { id: "MARK-RECEIVING" }, // BT-15
  },
  period: { start: "2026-07-02", end: "2026-07-20" },
  payee: {
    name: "MARK-PAYEE",
    identifiers: [{ id: "MARK-PAYEEID", scheme: "0088" }], // BT-60
    legalRegistration: { id: "MARK-PAYEEREG", scheme: "0088" }, // BT-61
  },
  // BG-11
  sellerTaxRepresentative: {
    name: "MARK-TAXREPNAME",
    vatId: "MARK-TAXREPVAT",
    address: {
      line1: "MARK-TAXREPLINE1",
      line2: "MARK-TAXREPLINE2",
      line3: "MARK-TAXREPLINE3",
      city: "MARK-TAXREPCITY",
      postCode: "44444",
      subdivision: "MARK-TAXREPSUB",
      country: "DE",
    },
  },
  lines: [
    {
      id: "MARK-LINEID",
      name: "MARK-ITEMNAME",
      description: "MARK-ITEMDESCR",
      sellerItemId: "MARK-SELLERITEM",
      buyerItemId: "MARK-BUYERITEM",
      standardItemId: { id: "MARK-GTIN", scheme: "0160" },
      quantity: 3,
      unit: "C62",
      netUnitPrice: 250,
      priceBaseQuantity: 10,
      // BT-148 / BT-147: the net price is the gross less its discount, per the same 10 units.
      grossPrice: {
        amount: 260,
        baseQuantity: { value: 10, unit: "C62" },
        allowancesCharges: [{ isCharge: false, amount: 10 }],
      },
      vat: { category: "S", ratePercent: 19 },
      period: { start: "2026-07-02", end: "2026-07-20" },
      notes: [{ text: "MARK-LINENOTE" }],
      objectRefs: [{ id: "MARK-LINEOBJECT", scheme: "AAA" }], // BT-128
      purchaseOrder: { lineId: "MARK-ORDERLINE" }, // BT-132
      buyerAccountingRefs: [{ id: "MARK-LINEACCOUNT" }], // BT-133
      originCountry: "CH", // BT-159 - a country CODE, so no marker fits
      // BT-158 - the scheme is UNTDID 7143, validated
      classifications: [{ code: "MARK-CLASSCODE", scheme: "HS", schemeVersion: "MARK-CLASSVER" }],
      attributes: [{ name: "MARK-ATTRNAME", value: "MARK-ATTRVALUE" }], // BG-32
      allowancesCharges: [
        {
          isCharge: false,
          // Stated as a RATE, so the amount is derived (BT-137/138) - the other shape of the union.
          baseAmount: 100,
          percent: 5,
          reason: "MARK-LINEALLOWANCE",
          reasonCode: "95", // BT-140
        },
      ],
    },
    {
      name: "MARK-REVERSECHARGE",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 400,
      vat: { category: "AE" },
    },
  ],
  allowancesCharges: [
    {
      isCharge: false,
      baseAmount: 200,
      percent: 10, // BT-93 / BT-94 - amount derived as 20.00, same figure as before
      vat: { category: "S", ratePercent: 19 },
      reason: "MARK-DOCALLOWANCE",
    },
    {
      isCharge: true,
      amount: 15,
      vat: { category: "S", ratePercent: 19 },
      reason: "MARK-DOCCHARGE",
      reasonCode: "ZZZ", // BT-105
    },
  ],
  vatExemptionReasons: { AE: { text: "MARK-EXEMPTTEXT", code: "MARK-EXEMPTCODE" } },
  payment: {
    means: [
      {
        code: "58",
        text: "MARK-MEANSTEXT",
        account: { iban: "MARK-IBAN", name: "MARK-ACCOUNTNAME", bic: "MARK-BIC" },
        // BG-19 - the three fields CII scatters over three blocks and UBL keeps in two.
        debitedAccount: { iban: "MARK-DEBITEDIBAN" },
        card: { number: "MARK-CARDNO", holder: "MARK-CARDHOLDER" }, // BG-18
      },
      // BG-17 again, with an account that is no IBAN (BT-84).
      { code: "30", account: { accountNumber: "MARK-ACCOUNTNO" } },
    ],
    reference: "MARK-PAYREF",
    creditorId: "MARK-CREDITORID",
    terms: [
      {
        description: "MARK-TERMS",
        dueDate: "2026-09-08",
        mandateReference: "MARK-MANDATE",
        // Two tiers, and the second names its own base - so both shapes of the BT-20 line are covered.
        cashDiscounts: [
          { days: 14, percent: 2 },
          { days: 30, percent: 1, baseAmount: 500 },
        ],
      },
    ],
  },
  paidAmount: 100,
  roundingAmount: 0.03, // BT-114
};

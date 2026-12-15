// Where every UBL element of an EN 16931 / XRechnung invoice lives in the model - the UBL twin of
// `binding.ts`, with the same model paths. UBL has no register like Factur-X's; the tests hold this
// table to the CII binding (every EN field has a UBL place), to the model and to the UBL 2.1 schema.
//
// Paths are written for an Invoice. A CreditNote names four elements differently; `invoicePath`
// renames them before a lookup.

const R = "/Invoice";
const LINE = `${R}/cac:InvoiceLine`;
const ITEM = `${LINE}/cac:Item`;

/** CreditNote spelling -> Invoice spelling. */
const CREDIT_NOTE: [RegExp, string][] = [
  [/^\/CreditNote/, "/Invoice"],
  [/\/cac:CreditNoteLine/g, "/cac:InvoiceLine"],
  [/\/cbc:CreditedQuantity/g, "/cbc:InvoicedQuantity"],
  [/\/cbc:CreditNoteTypeCode/g, "/cbc:InvoiceTypeCode"],
];

export const invoicePath = (path: string): string =>
  CREDIT_NOTE.reduce((p, [from, to]) => p.replace(from, to), path);

const ADDRESS: [string, string][] = [
  ["cbc:StreetName", "line1"],
  ["cbc:AdditionalStreetName", "line2"],
  ["cac:AddressLine/cbc:Line", "line3"],
  ["cbc:CityName", "city"],
  ["cbc:PostalZone", "postCode"],
  ["cbc:CountrySubentity", "subdivision"],
  ["cac:Country/cbc:IdentificationCode", "country"],
];

/** `fields` relative to `base` / `model`; "a | b" (two fields on one element) is prefixed on both sides. */
const at = (base: string, model: string, fields: [string, string][]): [string, string][] =>
  fields.map(([ubl, field]) => [
    `${base}/${ubl}`,
    field
      .split(" | ")
      .map((f) => `${model}.${f}`)
      .join(" | "),
  ]);

/**
 * A party's fields. Seller and buyer name their legal name in PartyLegalEntity and their trading
 * name in PartyName; the payee and the tax representative have only a PartyName, which is their name.
 */
function party(base: string, model: string, legal: boolean): [string, string][] {
  return at(base, model, [
    ["cbc:EndpointID", "electronicAddress.id"],
    ["cbc:EndpointID/@schemeID", "electronicAddress.scheme"],
    ["cac:PartyIdentification/cbc:ID", "identifiers[].id"],
    ["cac:PartyIdentification/cbc:ID/@schemeID", "identifiers[].scheme"],
    ["cac:PartyName/cbc:Name", legal ? "tradingName" : "name"],
    ...ADDRESS.map(([ubl, f]): [string, string] => [`cac:PostalAddress/${ubl}`, `address.${f}`]),
    ["cac:PartyTaxScheme/cbc:CompanyID", "vatId | taxNumber"],
    ["cac:PartyLegalEntity/cbc:RegistrationName", "name"],
    ["cac:PartyLegalEntity/cbc:CompanyID", "legalRegistration.id"],
    ["cac:PartyLegalEntity/cbc:CompanyID/@schemeID", "legalRegistration.scheme"],
    ["cac:PartyLegalEntity/cbc:CompanyLegalForm", "description"],
    ["cac:Contact/cbc:Name", "contacts[].name"],
    ["cac:Contact/cbc:Telephone", "contacts[].phone"],
    ["cac:Contact/cbc:ElectronicMail", "contacts[].email"],
  ]);
}

const ALLOWANCE: [string, string][] = [
  ["cbc:ChargeIndicator", "isCharge"],
  ["cbc:AllowanceChargeReasonCode", "reasonCode"],
  ["cbc:AllowanceChargeReason", "reason"],
  ["cbc:MultiplierFactorNumeric", "percent"],
  ["cbc:Amount", "amount"],
  ["cbc:BaseAmount", "baseAmount"],
];

const LINE_FIELDS: [string, string][] = [
  ["cbc:ID", "id"],
  ["cbc:Note", "notes[].text"],
  ["cbc:InvoicedQuantity", "quantity"],
  ["cbc:InvoicedQuantity/@unitCode", "unit"],
  ["cbc:LineExtensionAmount", "totals.net"],
  ["cbc:AccountingCost", "buyerAccountingRefs[].id"],
  ["cac:InvoicePeriod/cbc:StartDate", "period.start"],
  ["cac:InvoicePeriod/cbc:EndDate", "period.end"],
  ["cac:OrderLineReference/cbc:LineID", "purchaseOrder.lineId"],
  ["cac:DocumentReference/cbc:ID", "objectRefs[].id"],
  ["cac:DocumentReference/cbc:ID/@schemeID", "objectRefs[].scheme"],
  ...at("cac:AllowanceCharge", "allowancesCharges[]", ALLOWANCE),
  ["cac:Item/cbc:Description", "description"],
  ["cac:Item/cbc:Name", "name"],
  ["cac:Item/cac:BuyersItemIdentification/cbc:ID", "buyerItemId"],
  ["cac:Item/cac:SellersItemIdentification/cbc:ID", "sellerItemId"],
  ["cac:Item/cac:StandardItemIdentification/cbc:ID", "standardItemId.id"],
  ["cac:Item/cac:StandardItemIdentification/cbc:ID/@schemeID", "standardItemId.scheme"],
  ["cac:Item/cac:OriginCountry/cbc:IdentificationCode", "originCountry"],
  ["cac:Item/cac:CommodityClassification/cbc:ItemClassificationCode", "classifications[].code"],
  [
    "cac:Item/cac:CommodityClassification/cbc:ItemClassificationCode/@listID",
    "classifications[].scheme",
  ],
  [
    "cac:Item/cac:CommodityClassification/cbc:ItemClassificationCode/@listVersionID",
    "classifications[].schemeVersion",
  ],
  ["cac:Item/cac:ClassifiedTaxCategory/cbc:ID", "vat.category"],
  ["cac:Item/cac:ClassifiedTaxCategory/cbc:Percent", "vat.ratePercent"],
  ["cac:Item/cac:AdditionalItemProperty/cbc:Name", "attributes[].name"],
  ["cac:Item/cac:AdditionalItemProperty/cbc:Value", "attributes[].value"],
  ["cac:Price/cbc:PriceAmount", "netUnitPrice"],
  ["cac:Price/cbc:BaseQuantity", "priceBaseQuantity"],
  ["cac:Price/cbc:BaseQuantity/@unitCode", "priceBaseUnit"],
  // UBL states the gross price only as the base of the price discount (BT-148 = its BaseAmount).
  ["cac:Price/cac:AllowanceCharge/cbc:ChargeIndicator", "grossPrice.allowancesCharges[].isCharge"],
  ["cac:Price/cac:AllowanceCharge/cbc:Amount", "grossPrice.allowancesCharges[].amount"],
  ["cac:Price/cac:AllowanceCharge/cbc:BaseAmount", "grossPrice.amount"],
];

const SUPPORTING = `${R}/cac:AdditionalDocumentReference`;

/** UBL path -> model path. */
export const UBL_FIELDS: ReadonlyMap<string, string> = new Map<string, string>([
  [`${R}/cbc:ProfileID`, "businessProcess"],
  [`${R}/cbc:ID`, "number"],
  [`${R}/cbc:IssueDate`, "issueDate"],
  [`${R}/cbc:DueDate`, "payment.terms[].dueDate"],
  [`${R}/cbc:InvoiceTypeCode`, "type"],
  [`${R}/cbc:Note`, "notes[].text"],
  [`${R}/cbc:TaxPointDate`, "taxPointDate"],
  [`${R}/cbc:DocumentCurrencyCode`, "currency"],
  [`${R}/cbc:TaxCurrencyCode`, "taxCurrency"],
  [`${R}/cbc:AccountingCost`, "buyerAccountingRefs[].id"],
  [`${R}/cbc:BuyerReference`, "buyerReference"],
  [`${R}/cac:InvoicePeriod/cbc:StartDate`, "period.start"],
  [`${R}/cac:InvoicePeriod/cbc:EndDate`, "period.end"],
  [`${R}/cac:InvoicePeriod/cbc:DescriptionCode`, "taxPointDateCode"],
  [`${R}/cac:OrderReference/cbc:ID`, "purchaseOrder.id"],
  [`${R}/cac:OrderReference/cbc:SalesOrderID`, "salesOrder.id"],
  [`${R}/cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID`, "precedingInvoices[].id"],
  [
    `${R}/cac:BillingReference/cac:InvoiceDocumentReference/cbc:IssueDate`,
    "precedingInvoices[].issueDate",
  ],
  [`${R}/cac:DespatchDocumentReference/cbc:ID`, "delivery.despatchAdvice.id"],
  [`${R}/cac:ReceiptDocumentReference/cbc:ID`, "delivery.receivingAdvice.id"],
  [`${R}/cac:OriginatorDocumentReference/cbc:ID`, "tenders[].id"],
  [`${R}/cac:ContractDocumentReference/cbc:ID`, "contract.id"],
  [`${SUPPORTING}/cbc:ID`, "supportingDocuments[].id"],
  [`${SUPPORTING}/cbc:DocumentDescription`, "supportingDocuments[].name"],
  [
    `${SUPPORTING}/cac:Attachment/cbc:EmbeddedDocumentBinaryObject`,
    "supportingDocuments[].file.content",
  ],
  [
    `${SUPPORTING}/cac:Attachment/cbc:EmbeddedDocumentBinaryObject/@mimeCode`,
    "supportingDocuments[].file.mimeType",
  ],
  [
    `${SUPPORTING}/cac:Attachment/cbc:EmbeddedDocumentBinaryObject/@filename`,
    "supportingDocuments[].file.filename",
  ],
  [`${SUPPORTING}/cac:Attachment/cac:ExternalReference/cbc:URI`, "supportingDocuments[].url"],
  [`${R}/cac:ProjectReference/cbc:ID`, "project.id"],
  ...party(`${R}/cac:AccountingSupplierParty/cac:Party`, "seller", true),
  ...party(`${R}/cac:AccountingCustomerParty/cac:Party`, "buyer", true),
  ...party(`${R}/cac:PayeeParty`, "payee", false),
  ...party(`${R}/cac:TaxRepresentativeParty`, "sellerTaxRepresentative", false),
  [`${R}/cac:Delivery/cbc:ActualDeliveryDate`, "delivery.date"],
  [`${R}/cac:Delivery/cac:DeliveryLocation/cbc:ID`, "delivery.shipTo.identifiers[].id"],
  [
    `${R}/cac:Delivery/cac:DeliveryLocation/cbc:ID/@schemeID`,
    "delivery.shipTo.identifiers[].scheme",
  ],
  ...at(`${R}/cac:Delivery/cac:DeliveryLocation/cac:Address`, "delivery.shipTo.address", ADDRESS),
  [`${R}/cac:Delivery/cac:DeliveryParty/cac:PartyName/cbc:Name`, "delivery.shipTo.name"],
  ...at(`${R}/cac:PaymentMeans`, "payment.means[]", [
    ["cbc:PaymentMeansCode", "code"],
    ["cbc:PaymentMeansCode/@name", "text"],
    ["cac:CardAccount/cbc:PrimaryAccountNumberID", "card.number"],
    ["cac:CardAccount/cbc:NetworkID", "card.network"],
    ["cac:CardAccount/cbc:HolderName", "card.holder"],
    ["cac:PayeeFinancialAccount/cbc:ID", "account.iban | account.accountNumber"],
    ["cac:PayeeFinancialAccount/cbc:Name", "account.name"],
    ["cac:PayeeFinancialAccount/cac:FinancialInstitutionBranch/cbc:ID", "account.bic"],
    ["cac:PaymentMandate/cac:PayerFinancialAccount/cbc:ID", "debitedAccount.iban"],
  ]),
  [`${R}/cac:PaymentMeans/cbc:PaymentID`, "payment.reference"],
  [`${R}/cac:PaymentMeans/cbc:PaymentDueDate`, "payment.terms[].dueDate"],
  [`${R}/cac:PaymentMeans/cac:PaymentMandate/cbc:ID`, "payment.terms[].mandateReference"],
  [`${R}/cac:PaymentTerms/cbc:Note`, "payment.terms[].description"],
  [`${R}/cac:PrepaidPayment/cbc:ID`, "thirdPartyPayments[].type"],
  [`${R}/cac:PrepaidPayment/cbc:PaidAmount`, "thirdPartyPayments[].amount"],
  [`${R}/cac:PrepaidPayment/cbc:InstructionID`, "thirdPartyPayments[].description"],
  ...at(`${R}/cac:AllowanceCharge`, "allowancesCharges[]", [
    ...ALLOWANCE,
    ["cac:TaxCategory/cbc:ID", "vat.category"],
    ["cac:TaxCategory/cbc:Percent", "vat.ratePercent"],
  ]),
  [`${R}/cac:TaxTotal/cbc:TaxAmount`, "totals.taxTotal | taxTotalInTaxCurrency"],
  ...at(`${R}/cac:TaxTotal/cac:TaxSubtotal`, "totals.vatBreakdown[]", [
    ["cbc:TaxableAmount", "taxableAmount"],
    ["cbc:TaxAmount", "taxAmount"],
    ["cac:TaxCategory/cbc:ID", "category"],
    ["cac:TaxCategory/cbc:Percent", "ratePercent"],
  ]),
  [
    `${R}/cac:TaxTotal/cac:TaxSubtotal/cac:TaxCategory/cbc:TaxExemptionReason`,
    "vatExemptionReasons.text",
  ],
  [
    `${R}/cac:TaxTotal/cac:TaxSubtotal/cac:TaxCategory/cbc:TaxExemptionReasonCode`,
    "vatExemptionReasons.code",
  ],
  ...at(`${R}/cac:LegalMonetaryTotal`, "totals", [
    ["cbc:LineExtensionAmount", "lineTotal"],
    ["cbc:TaxExclusiveAmount", "taxBasisTotal"],
    ["cbc:TaxInclusiveAmount", "grandTotal"],
    ["cbc:AllowanceTotalAmount", "allowanceTotal"],
    ["cbc:ChargeTotalAmount", "chargeTotal"],
    ["cbc:PayableAmount", "duePayable"],
  ]),
  [`${R}/cac:LegalMonetaryTotal/cbc:PrepaidAmount`, "paidAmount"],
  [`${R}/cac:LegalMonetaryTotal/cbc:PayableRoundingAmount`, "roundingAmount"],
  ...at(LINE, "lines[]", LINE_FIELDS),
]);

/**
 * The UBL elements that are one model list entry per occurrence. `payment.terms[]` is the exception:
 * UBL spreads EN 16931's one set of payment terms over three elements (DueDate, PaymentTerms,
 * PaymentMandate), which all fill the one entry.
 */
export const UBL_LIST_ELEMENTS: ReadonlySet<string> = new Set([
  `${R}/cbc:Note`,
  `${R}/cbc:AccountingCost`,
  `${R}/cac:BillingReference`,
  `${R}/cac:OriginatorDocumentReference`,
  SUPPORTING,
  ...[
    "AccountingSupplierParty/cac:Party",
    "AccountingCustomerParty/cac:Party",
    "PayeeParty",
  ].flatMap((p) => [`${R}/cac:${p}/cac:PartyIdentification`, `${R}/cac:${p}/cac:Contact`]),
  `${R}/cac:TaxRepresentativeParty/cac:PartyIdentification`,
  `${R}/cac:TaxRepresentativeParty/cac:Contact`,
  `${R}/cac:Delivery/cac:DeliveryLocation/cbc:ID`,
  `${R}/cac:PaymentMeans`,
  `${R}/cac:PrepaidPayment`,
  `${R}/cac:AllowanceCharge`,
  `${R}/cac:TaxTotal/cac:TaxSubtotal`,
  LINE,
  `${LINE}/cbc:Note`,
  `${LINE}/cbc:AccountingCost`,
  `${LINE}/cac:DocumentReference`,
  `${LINE}/cac:AllowanceCharge`,
  `${ITEM}/cac:CommodityClassification`,
  `${ITEM}/cac:AdditionalItemProperty`,
  `${LINE}/cac:Price/cac:AllowanceCharge`,
]);

/** One entry whatever the number of elements; see UBL_LIST_ELEMENTS. */
export const UBL_SINGLE_ENTRY: ReadonlySet<string> = new Set(["payment.terms[]"]);

/** Elements whose content is syntax: a fixed value, or a code that decides where the rest goes. */
export const UBL_SYNTAX: ReadonlyMap<string, string> = new Map([
  [`${R}/cbc:UBLVersionID`, "the UBL version, 2.1"],
  [`${R}/cbc:CustomizationID`, "the profile; readInvoice returns it as `profile`"],
  [`${SUPPORTING}/cbc:DocumentTypeCode`, "130 makes it an invoiced object (BT-18), 50 a project"],
  [`${LINE}/cac:DocumentReference/cbc:DocumentTypeCode`, "130: the line's invoiced object"],
  [`${R}/cac:TaxTotal/cac:TaxSubtotal/cac:TaxCategory/cac:TaxScheme/cbc:ID`, "tax scheme, VAT"],
  [`${R}/cac:AllowanceCharge/cac:TaxCategory/cac:TaxScheme/cbc:ID`, "tax scheme, VAT"],
  [`${ITEM}/cac:ClassifiedTaxCategory/cac:TaxScheme/cbc:ID`, "tax scheme, VAT"],
  ...[
    "AccountingSupplierParty/cac:Party",
    "AccountingCustomerParty/cac:Party",
    "PayeeParty",
    "TaxRepresentativeParty",
  ].map((p): [string, string] => [
    `${R}/cac:${p}/cac:PartyTaxScheme/cac:TaxScheme/cbc:ID`,
    "VAT = VAT id (BT-31), anything else = tax number (BT-32)",
  ]),
]);

/** An AdditionalDocumentReference is a supporting document unless its type code says otherwise. */
export const UBL_ADDITIONAL = {
  element: SUPPORTING,
  /** Type code -> the model field its ID is, and the field its schemeID is. */
  byType: {
    "130": { id: "invoicedObjects[].id", scheme: "invoicedObjects[].scheme" },
    // A credit note has no ProjectReference; its project is an additional document of type 50.
    "50": { id: "project.id" },
  } as Record<string, { id: string; scheme?: string }>,
};

/** XRechnung's sub invoice line (BG-DEX-01): a line inside a line, read as a line with a parent. */
export const UBL_SUB_LINE = "cac:SubInvoiceLine";

/** What a card's NetworkID says when the invoice names no network: UBL requires one, EN 16931 has none. */
export const NO_NETWORK = "NA";

/** BT-90, the SEPA creditor id, is a PartyIdentification of the seller or payee with this scheme. */
export const SEPA_CREDITOR_SCHEME = "SEPA";

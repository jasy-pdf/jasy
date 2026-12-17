// Where every row of the term register lives in the model - the CII binding, as data. The reader
// follows it, the tests hold the model to it: a register row without a place here is a term we
// would silently drop.
//
// A binding is a model path: `.` steps into a field, `[]` into each element of a list.
// `syntax` rows carry no business data of their own (a date format, the fixed tax type "VAT", the
// type code that says which reference a document is): the reader consumes them, the model has no
// field for them.

import { TERMS, type Term } from "../terms.ts";

export type Binding = { path: string } | { syntax: string };

const I = "/rsm:CrossIndustryInvoice";
const T = `${I}/rsm:SupplyChainTradeTransaction`;
const L = `${T}/ram:IncludedSupplyChainTradeLineItem`;
const LA = `${L}/ram:SpecifiedLineTradeAgreement`;
const LD = `${L}/ram:SpecifiedLineTradeDelivery`;
const LS = `${L}/ram:SpecifiedLineTradeSettlement`;
const LP = `${L}/ram:SpecifiedTradeProduct`;
const A = `${T}/ram:ApplicableHeaderTradeAgreement`;
const D = `${T}/ram:ApplicableHeaderTradeDelivery`;
const S = `${T}/ram:ApplicableHeaderTradeSettlement`;

/** Every party in the tree and the model field it lands in. */
const PARTIES: [string, string][] = [
  [`${A}/ram:SellerTradeParty`, "seller"],
  [`${A}/ram:BuyerTradeParty`, "buyer"],
  [`${A}/ram:SalesAgentTradeParty`, "salesAgent"],
  [`${A}/ram:BuyerTaxRepresentativeTradeParty`, "buyerTaxRepresentative"],
  [`${A}/ram:SellerTaxRepresentativeTradeParty`, "sellerTaxRepresentative"],
  [`${A}/ram:ProductEndUserTradeParty`, "productEndUser"],
  [`${A}/ram:BuyerAgentTradeParty`, "buyerAgent"],
  [`${D}/ram:ShipToTradeParty`, "delivery.shipTo"],
  [`${D}/ram:UltimateShipToTradeParty`, "delivery.ultimateShipTo"],
  [`${D}/ram:ShipFromTradeParty`, "delivery.shipFrom"],
  [`${S}/ram:InvoicerTradeParty`, "invoicer"],
  [`${S}/ram:InvoiceeTradeParty`, "invoicee"],
  [`${S}/ram:PayeeTradeParty`, "payee"],
  [`${S}/ram:PayerTradeParty`, "payer"],
  [`${S}/ram:SpecifiedTradePaymentTerms/ram:PayeeTradeParty`, "payment.terms[].payee"],
  [`${LP}/ram:ManufacturerTradeParty`, "lines[].manufacturer"],
  [`${LA}/ram:ItemSellerTradeParty`, "lines[].itemSeller"],
  [`${LD}/ram:ShipToTradeParty`, "lines[].shipTo"],
  [`${LD}/ram:UltimateShipToTradeParty`, "lines[].ultimateShipTo"],
];

const ADDRESS: [string, string][] = [
  ["ram:PostcodeCode", "postCode"],
  ["ram:LineOne", "line1"],
  ["ram:LineTwo", "line2"],
  ["ram:LineThree", "line3"],
  ["ram:CityName", "city"],
  ["ram:CountryID", "country"],
  ["ram:CountrySubDivisionName", "subdivision"],
];

/** The fields of a party, relative to the party element. */
const PARTY_FIELDS: [string, string][] = [
  ["ram:ID", "identifiers[].id"],
  ["ram:GlobalID", "identifiers[].id"],
  ["ram:GlobalID/@schemeID", "identifiers[].scheme"],
  ["ram:Name", "name"],
  ["ram:RoleCode", "roleCode"],
  ["ram:Description", "description"],
  ["ram:SpecifiedLegalOrganization/ram:ID", "legalRegistration.id"],
  ["ram:SpecifiedLegalOrganization/ram:ID/@schemeID", "legalRegistration.scheme"],
  ["ram:SpecifiedLegalOrganization/ram:TradingBusinessName", "tradingName"],
  ...ADDRESS.map(([cii, f]): [string, string] => [
    `ram:SpecifiedLegalOrganization/ram:PostalTradeAddress/${cii}`,
    `legalAddress.${f}`,
  ]),
  ["ram:DefinedTradeContact/ram:PersonName", "contacts[].name"],
  ["ram:DefinedTradeContact/ram:DepartmentName", "contacts[].department"],
  ["ram:DefinedTradeContact/ram:TypeCode", "contacts[].typeCode"],
  [
    "ram:DefinedTradeContact/ram:TelephoneUniversalCommunication/ram:CompleteNumber",
    "contacts[].phone",
  ],
  ["ram:DefinedTradeContact/ram:FaxUniversalCommunication/ram:CompleteNumber", "contacts[].fax"],
  ["ram:DefinedTradeContact/ram:EmailURIUniversalCommunication/ram:URIID", "contacts[].email"],
  ...ADDRESS.map(([cii, f]): [string, string] => [`ram:PostalTradeAddress/${cii}`, `address.${f}`]),
  ["ram:URIUniversalCommunication/ram:URIID", "electronicAddress.id"],
  ["ram:URIUniversalCommunication/ram:URIID/@schemeID", "electronicAddress.scheme"],
  // VA and FC registrations are told apart by their scheme; see TAX_REGISTRATION.
  ["ram:SpecifiedTaxRegistration/ram:ID", "vatId | taxNumber"],
  ["ram:SpecifiedTaxRegistration/ram:ID/@schemeID", "syntax: VA = vatId, FC = taxNumber"],
];

/** Document references: the element, and the model field it lands in. */
const REFERENCES: [string, string][] = [
  [`${A}/ram:SellerOrderReferencedDocument`, "salesOrder"],
  [`${A}/ram:BuyerOrderReferencedDocument`, "purchaseOrder"],
  [`${A}/ram:QuotationReferencedDocument`, "quotation"],
  [`${A}/ram:ContractReferencedDocument`, "contract"],
  [`${A}/ram:UltimateCustomerOrderReferencedDocument`, "ultimateCustomerOrders[]"],
  [`${D}/ram:DespatchAdviceReferencedDocument`, "delivery.despatchAdvice"],
  [`${D}/ram:ReceivingAdviceReferencedDocument`, "delivery.receivingAdvice"],
  [`${D}/ram:DeliveryNoteReferencedDocument`, "delivery.deliveryNote"],
  [`${S}/ram:InvoiceReferencedDocument`, "precedingInvoices[]"],
  [
    `${S}/ram:SpecifiedAdvancePayment/ram:InvoiceSpecifiedReferencedDocument`,
    "advancePayments[].invoice",
  ],
  [`${LA}/ram:SellerOrderReferencedDocument`, "lines[].salesOrder"],
  [`${LA}/ram:BuyerOrderReferencedDocument`, "lines[].purchaseOrder"],
  [`${LA}/ram:QuotationReferencedDocument`, "lines[].quotation"],
  [`${LA}/ram:ContractReferencedDocument`, "lines[].contract"],
  [`${LA}/ram:AdditionalReferencedDocument`, "lines[].additionalDocuments[]"],
  [`${LA}/ram:UltimateCustomerOrderReferencedDocument`, "lines[].ultimateCustomerOrders[]"],
  [`${LD}/ram:DespatchAdviceReferencedDocument`, "lines[].despatchAdvice"],
  [`${LD}/ram:ReceivingAdviceReferencedDocument`, "lines[].receivingAdvice"],
  [`${LD}/ram:DeliveryNoteReferencedDocument`, "lines[].deliveryNote"],
  [`${LS}/ram:InvoiceReferencedDocument`, "lines[].precedingInvoices[]"],
];

const DATE = "qdt:DateTimeString";
const REFERENCE_FIELDS: [string, string][] = [
  ["ram:IssuerAssignedID", "id"],
  ["ram:LineID", "lineId"],
  ["ram:TypeCode", "typeCode"],
  ["ram:ReferenceTypeCode", "referenceTypeCode"],
  ["ram:Name", "name"],
  ["ram:URIID", "url"],
  ["ram:AttachmentBinaryObject", "file.content"],
  ["ram:AttachmentBinaryObject/@mimeCode", "file.mimeType"],
  ["ram:AttachmentBinaryObject/@filename", "file.filename"],
  [`ram:FormattedIssueDateTime/${DATE}`, "issueDate"],
];

/** The header AdditionalReferencedDocument holds three terms, told apart by its TypeCode. */
export const ADDITIONAL_DOCUMENT = `${A}/ram:AdditionalReferencedDocument`;
export const ADDITIONAL_TYPES: Record<string, string> = {
  "916": "supportingDocuments[]",
  "50": "tenders[]",
  "130": "invoicedObjects[]",
};
const ADDITIONAL_BY_ID: Record<string, string> = {
  "BT-122": "supportingDocuments[].id",
  "BT-123": "supportingDocuments[].name",
  "BT-124": "supportingDocuments[].url",
  "BT-125": "supportingDocuments[].file.content",
  "BT-125-1": "supportingDocuments[].file.mimeType",
  "BT-125-2": "supportingDocuments[].file.filename",
  "BT-X-149": "supportingDocuments[].issueDate",
  "BT-17": "tenders[].id",
  "BT-X-556": "tenders[].issueDate",
  "BT-18": "invoicedObjects[].id",
  "BT-18-1": "invoicedObjects[].scheme",
  "BT-X-557": "invoicedObjects[].issueDate",
};

/** A tax element (line VAT, a price's included tax, an allowance's category ...), relative to it. */
const TAX_FIELDS: [string, string][] = [
  ["ram:CalculatedAmount", "amount"],
  ["ram:TypeCode", "typeCode"],
  ["ram:ExemptionReason", "exemption.text"],
  ["ram:ExemptionReasonCode", "exemption.code"],
  ["ram:CategoryCode", "category"],
  ["ram:RateApplicablePercent", "ratePercent"],
  ["ram:GrandTotalAmount", "grandTotal"],
  ["ram:DueDateTypeCode", "dueDateTypeCode"],
];

/** Allowance or charge, relative to the element. */
const ALLOWANCE_FIELDS: [string, string][] = [
  ["ram:ChargeIndicator/udt:Indicator", "isCharge"],
  ["ram:CalculationPercent", "percent"],
  ["ram:BasisAmount", "baseAmount"],
  ["ram:ActualAmount", "amount"],
  ["ram:ReasonCode", "reasonCode"],
  ["ram:ReasonCode/@listID", "reasonCodeList"],
  ["ram:Reason", "reason"],
  ["ram:SequenceNumeric", "sequence"],
  ["ram:BasisQuantity", "baseQuantity.value"],
  ["ram:BasisQuantity/@unitCode", "baseQuantity.unit"],
  ["ram:CategoryTradeTax/ram:CategoryCode", "vat.category"],
  ["ram:CategoryTradeTax/ram:RateApplicablePercent", "vat.ratePercent"],
  ["ram:CategoryTradeTax/ram:ExemptionReason", "vatExemption.text"],
  ["ram:CategoryTradeTax/ram:ExemptionReasonCode", "vatExemption.code"],
  ["ram:CategoryTradeTax/ram:GrandTotalAmount", "grandTotal"],
];

/** Everything that is neither a party, a reference, a tax nor an allowance: full path -> model path. */
const FIELDS: [string, string][] = [
  [`${I}/rsm:ExchangedDocumentContext/ram:TestIndicator/udt:Indicator`, "isTest"],
  [
    `${I}/rsm:ExchangedDocumentContext/ram:BusinessProcessSpecifiedDocumentContextParameter/ram:ID`,
    "businessProcess",
  ],
  [`${I}/rsm:ExchangedDocument/ram:ID`, "number"],
  [`${I}/rsm:ExchangedDocument/ram:Name`, "documentName"],
  [`${I}/rsm:ExchangedDocument/ram:TypeCode`, "type"],
  [`${I}/rsm:ExchangedDocument/ram:IssueDateTime/udt:DateTimeString`, "issueDate"],
  [`${I}/rsm:ExchangedDocument/ram:CopyIndicator/udt:Indicator`, "isCopy"],
  [`${I}/rsm:ExchangedDocument/ram:LanguageID`, "language"],
  [`${I}/rsm:ExchangedDocument/ram:IncludedNote/ram:ContentCode`, "notes[].contentCode"],
  [`${I}/rsm:ExchangedDocument/ram:IncludedNote/ram:Content`, "notes[].text"],
  [`${I}/rsm:ExchangedDocument/ram:IncludedNote/ram:SubjectCode`, "notes[].subjectCode"],
  [
    `${I}/rsm:ExchangedDocument/ram:EffectiveSpecifiedPeriod/ram:CompleteDateTime/udt:DateTimeString`,
    "contractualDueDate",
  ],

  [`${L}/ram:AssociatedDocumentLineDocument/ram:LineID`, "lines[].id"],
  [`${L}/ram:AssociatedDocumentLineDocument/ram:ParentLineID`, "lines[].parentId"],
  [`${L}/ram:AssociatedDocumentLineDocument/ram:LineStatusCode`, "lines[].statusCode"],
  [`${L}/ram:AssociatedDocumentLineDocument/ram:LineStatusReasonCode`, "lines[].statusReasonCode"],
  [
    `${L}/ram:AssociatedDocumentLineDocument/ram:IncludedNote/ram:ContentCode`,
    "lines[].notes[].contentCode",
  ],
  [`${L}/ram:AssociatedDocumentLineDocument/ram:IncludedNote/ram:Content`, "lines[].notes[].text"],
  [
    `${L}/ram:AssociatedDocumentLineDocument/ram:IncludedNote/ram:SubjectCode`,
    "lines[].notes[].subjectCode",
  ],
  [`${LP}/ram:ID`, "lines[].productId"],
  [`${LP}/ram:GlobalID`, "lines[].standardItemId.id"],
  [`${LP}/ram:GlobalID/@schemeID`, "lines[].standardItemId.scheme"],
  [`${LP}/ram:SellerAssignedID`, "lines[].sellerItemId"],
  [`${LP}/ram:BuyerAssignedID`, "lines[].buyerItemId"],
  [`${LP}/ram:IndustryAssignedID`, "lines[].industryItemId"],
  [`${LP}/ram:ModelID`, "lines[].modelId"],
  [`${LP}/ram:Name`, "lines[].name"],
  [`${LP}/ram:Description`, "lines[].description"],
  [`${LP}/ram:BatchID`, "lines[].batchIds[]"],
  [`${LP}/ram:BrandName`, "lines[].brandName"],
  [`${LP}/ram:ModelName`, "lines[].modelName"],
  [`${LP}/ram:ApplicableProductCharacteristic/ram:TypeCode`, "lines[].attributes[].typeCode"],
  [
    `${LP}/ram:ApplicableProductCharacteristic/ram:TypeCode/@listID`,
    "lines[].attributes[].typeCodeList",
  ],
  [`${LP}/ram:ApplicableProductCharacteristic/ram:Description`, "lines[].attributes[].name"],
  [
    `${LP}/ram:ApplicableProductCharacteristic/ram:ValueMeasure`,
    "lines[].attributes[].measure.value",
  ],
  [
    `${LP}/ram:ApplicableProductCharacteristic/ram:ValueMeasure/@unitCode`,
    "lines[].attributes[].measure.unit",
  ],
  [`${LP}/ram:ApplicableProductCharacteristic/ram:Value`, "lines[].attributes[].value"],
  [`${LP}/ram:DesignatedProductClassification/ram:ClassCode`, "lines[].classifications[].code"],
  [
    `${LP}/ram:DesignatedProductClassification/ram:ClassCode/@listID`,
    "lines[].classifications[].scheme",
  ],
  [
    `${LP}/ram:DesignatedProductClassification/ram:ClassCode/@listVersionID`,
    "lines[].classifications[].schemeVersion",
  ],
  [`${LP}/ram:DesignatedProductClassification/ram:ClassName`, "lines[].classifications[].name"],
  [`${LP}/ram:IndividualTradeProductInstance/ram:BatchID`, "lines[].instances[].batchId"],
  [
    `${LP}/ram:IndividualTradeProductInstance/ram:SupplierAssignedSerialID`,
    "lines[].instances[].serialId",
  ],
  [`${LP}/ram:OriginTradeCountry/ram:ID`, "lines[].originCountry"],
  [`${LP}/ram:IncludedReferencedProduct/ram:ID`, "lines[].includedItems[].productId"],
  [`${LP}/ram:IncludedReferencedProduct/ram:GlobalID`, "lines[].includedItems[].globalIds[].id"],
  [
    `${LP}/ram:IncludedReferencedProduct/ram:GlobalID/@schemeID`,
    "lines[].includedItems[].globalIds[].scheme",
  ],
  [
    `${LP}/ram:IncludedReferencedProduct/ram:SellerAssignedID`,
    "lines[].includedItems[].sellerItemId",
  ],
  [
    `${LP}/ram:IncludedReferencedProduct/ram:BuyerAssignedID`,
    "lines[].includedItems[].buyerItemId",
  ],
  [
    `${LP}/ram:IncludedReferencedProduct/ram:IndustryAssignedID`,
    "lines[].includedItems[].industryItemId",
  ],
  [`${LP}/ram:IncludedReferencedProduct/ram:Name`, "lines[].includedItems[].name"],
  [`${LP}/ram:IncludedReferencedProduct/ram:Description`, "lines[].includedItems[].description"],
  [
    `${LP}/ram:IncludedReferencedProduct/ram:UnitQuantity`,
    "lines[].includedItems[].quantity.value",
  ],
  [
    `${LP}/ram:IncludedReferencedProduct/ram:UnitQuantity/@unitCode`,
    "lines[].includedItems[].quantity.unit",
  ],

  [`${LA}/ram:ApplicableTradeDeliveryTerms/ram:DeliveryTypeCode`, "lines[].deliveryTerms.code"],
  [
    `${LA}/ram:ApplicableTradeDeliveryTerms/ram:RelevantTradeLocation/ram:CountryID`,
    "lines[].deliveryTerms.locationCountry",
  ],
  [
    `${LA}/ram:ApplicableTradeDeliveryTerms/ram:RelevantTradeLocation/ram:Name`,
    "lines[].deliveryTerms.locationName",
  ],
  // The first gross and net price are the EN 16931 ones; a second or third goes to additionalPrices.
  [`${LA}/ram:GrossPriceProductTradePrice/ram:TypeCode`, "lines[].grossPrice.typeCode"],
  [`${LA}/ram:GrossPriceProductTradePrice/ram:ChargeAmount`, "lines[].grossPrice.amount"],
  [
    `${LA}/ram:GrossPriceProductTradePrice/ram:BasisQuantity`,
    "lines[].grossPrice.baseQuantity.value",
  ],
  [
    `${LA}/ram:GrossPriceProductTradePrice/ram:BasisQuantity/@unitCode`,
    "lines[].grossPrice.baseQuantity.unit",
  ],
  [
    `${LA}/ram:GrossPriceProductTradePrice/ram:IncludedTradeTax/ram:GrandTotalAmount`,
    "lines[].grossPrice.grandTotal",
  ],
  [`${LA}/ram:NetPriceProductTradePrice/ram:TypeCode`, "lines[].netPriceTypeCode"],
  [`${LA}/ram:NetPriceProductTradePrice/ram:ChargeAmount`, "lines[].netUnitPrice"],
  [`${LA}/ram:NetPriceProductTradePrice/ram:BasisQuantity`, "lines[].priceBaseQuantity"],
  [`${LA}/ram:NetPriceProductTradePrice/ram:BasisQuantity/@unitCode`, "lines[].priceBaseUnit"],
  [`${LA}/ram:EffectiveNetProductTradePrice/ram:ChargeAmount`, "lines[].effectiveNetPrice.amount"],
  [
    `${LA}/ram:EffectiveNetProductTradePrice/ram:BasisQuantity`,
    "lines[].effectiveNetPrice.baseQuantity.value",
  ],
  [
    `${LA}/ram:EffectiveNetProductTradePrice/ram:BasisQuantity/@unitCode`,
    "lines[].effectiveNetPrice.baseQuantity.unit",
  ],

  [`${LD}/ram:BilledQuantity`, "lines[].quantity"],
  [`${LD}/ram:BilledQuantity/@unitCode`, "lines[].unit"],
  [`${LD}/ram:ChargeFreeQuantity`, "lines[].chargeFreeQuantity.value"],
  [`${LD}/ram:ChargeFreeQuantity/@unitCode`, "lines[].chargeFreeQuantity.unit"],
  [`${LD}/ram:PackageQuantity`, "lines[].packageQuantity.value"],
  [`${LD}/ram:PackageQuantity/@unitCode`, "lines[].packageQuantity.unit"],
  [`${LD}/ram:PerPackageUnitQuantity`, "lines[].perPackageQuantity.value"],
  [`${LD}/ram:PerPackageUnitQuantity/@unitCode`, "lines[].perPackageQuantity.unit"],
  [
    `${LD}/ram:ActualDeliverySupplyChainEvent/ram:OccurrenceDateTime/udt:DateTimeString`,
    "lines[].deliveryDate",
  ],

  [`${LS}/ram:BillingSpecifiedPeriod/ram:StartDateTime/udt:DateTimeString`, "lines[].period.start"],
  [`${LS}/ram:BillingSpecifiedPeriod/ram:EndDateTime/udt:DateTimeString`, "lines[].period.end"],
  [
    `${LS}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:LineTotalAmount`,
    "lines[].totals.net",
  ],
  [
    `${LS}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:ChargeTotalAmount`,
    "lines[].totals.charges",
  ],
  [
    `${LS}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:AllowanceTotalAmount`,
    "lines[].totals.allowances",
  ],
  // Two TaxTotalAmount, told apart by currencyID: the invoice currency, and the VAT accounting currency.
  [
    `${LS}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:TaxTotalAmount`,
    "lines[].totals.tax | lines[].totals.taxInTaxCurrency",
  ],
  [
    `${LS}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:TaxTotalAmount/@currencyID`,
    "syntax: tells the two tax totals apart",
  ],
  [
    `${LS}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:GrandTotalAmount`,
    "lines[].totals.grandTotal",
  ],
  [
    `${LS}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:TotalAllowanceChargeAmount`,
    "lines[].totals.allowanceChargeTotal",
  ],
  [`${LS}/ram:AdditionalReferencedDocument/ram:IssuerAssignedID`, "lines[].objectRefs[].id"],
  [`${LS}/ram:AdditionalReferencedDocument/ram:ReferenceTypeCode`, "lines[].objectRefs[].scheme"],
  [
    `${LS}/ram:ReceivableSpecifiedTradeAccountingAccount/ram:ID`,
    "lines[].buyerAccountingRefs[].id",
  ],
  [
    `${LS}/ram:ReceivableSpecifiedTradeAccountingAccount/ram:TypeCode`,
    "lines[].buyerAccountingRefs[].typeCode",
  ],

  [`${A}/ram:BuyerReference`, "buyerReference"],
  [`${A}/ram:ApplicableTradeDeliveryTerms/ram:DeliveryTypeCode`, "deliveryTerms.code"],
  [
    `${A}/ram:ApplicableTradeDeliveryTerms/ram:RelevantTradeLocation/ram:CountryID`,
    "deliveryTerms.locationCountry",
  ],
  [
    `${A}/ram:ApplicableTradeDeliveryTerms/ram:RelevantTradeLocation/ram:Name`,
    "deliveryTerms.locationName",
  ],
  [`${A}/ram:SpecifiedProcuringProject/ram:ID`, "project.id"],
  [`${A}/ram:SpecifiedProcuringProject/ram:Name`, "project.name"],

  [
    `${D}/ram:RelatedSupplyChainConsignment/ram:SpecifiedLogisticsTransportMovement/ram:ModeCode`,
    "delivery.transportModeCodes[]",
  ],
  [
    `${D}/ram:ActualDeliverySupplyChainEvent/ram:OccurrenceDateTime/udt:DateTimeString`,
    "delivery.date",
  ],

  [`${S}/ram:CreditorReferenceID`, "payment.creditorId"],
  [`${S}/ram:PaymentReference`, "payment.reference"],
  [`${S}/ram:TaxCurrencyCode`, "taxCurrency"],
  [`${S}/ram:InvoiceCurrencyCode`, "currency"],
  [`${S}/ram:InvoiceIssuerReference`, "sellerReference"],
  [
    `${S}/ram:TaxApplicableTradeCurrencyExchange/ram:SourceCurrencyCode`,
    "currencyExchange.sourceCurrency",
  ],
  [
    `${S}/ram:TaxApplicableTradeCurrencyExchange/ram:TargetCurrencyCode`,
    "currencyExchange.targetCurrency",
  ],
  [`${S}/ram:TaxApplicableTradeCurrencyExchange/ram:ConversionRate`, "currencyExchange.rate"],
  [
    `${S}/ram:TaxApplicableTradeCurrencyExchange/ram:ConversionRateDateTime/udt:DateTimeString`,
    "currencyExchange.date",
  ],
  [`${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:TypeCode`, "payment.means[].code"],
  [`${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:Information`, "payment.means[].text"],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:ApplicableTradeSettlementFinancialCard/ram:ID`,
    "payment.means[].card.number",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:ApplicableTradeSettlementFinancialCard/ram:CardholderName`,
    "payment.means[].card.holder",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayerPartyDebtorFinancialAccount/ram:IBANID`,
    "payment.means[].debitedAccount.iban",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayerPartyDebtorFinancialAccount/ram:AccountName`,
    "payment.means[].debitedAccount.name",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayerSpecifiedDebtorFinancialInstitution/ram:BICID`,
    "payment.means[].debitedAccount.bic",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:IBANID`,
    "payment.means[].account.iban",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:ProprietaryID`,
    "payment.means[].account.accountNumber",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:AccountName`,
    "payment.means[].account.name",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeeSpecifiedCreditorFinancialInstitution/ram:BICID`,
    "payment.means[].account.bic",
  ],
  // The breakdown's figures are stated totals; its exemption and tax point are per category on the invoice.
  [`${S}/ram:ApplicableTradeTax/ram:CalculatedAmount`, "totals.vatBreakdown[].taxAmount"],
  [`${S}/ram:ApplicableTradeTax/ram:BasisAmount`, "totals.vatBreakdown[].taxableAmount"],
  [`${S}/ram:ApplicableTradeTax/ram:LineTotalBasisAmount`, "totals.vatBreakdown[].lineTotal"],
  [
    `${S}/ram:ApplicableTradeTax/ram:AllowanceChargeBasisAmount`,
    "totals.vatBreakdown[].allowanceChargeTotal",
  ],
  [`${S}/ram:ApplicableTradeTax/ram:CategoryCode`, "totals.vatBreakdown[].category"],
  [`${S}/ram:ApplicableTradeTax/ram:RateApplicablePercent`, "totals.vatBreakdown[].ratePercent"],
  [`${S}/ram:ApplicableTradeTax/ram:GrandTotalAmount`, "totals.vatBreakdown[].grandTotal"],
  [`${S}/ram:ApplicableTradeTax/ram:ExemptionReason`, "vatExemptionReasons.text"],
  [`${S}/ram:ApplicableTradeTax/ram:ExemptionReasonCode`, "vatExemptionReasons.code"],
  [`${S}/ram:ApplicableTradeTax/ram:TaxPointDate/udt:DateString`, "taxPointDate"],
  [`${S}/ram:ApplicableTradeTax/ram:DueDateTypeCode`, "taxPointDateCode"],
  [`${S}/ram:BillingSpecifiedPeriod/ram:Description`, "period.description"],
  [`${S}/ram:BillingSpecifiedPeriod/ram:StartDateTime/udt:DateTimeString`, "period.start"],
  [`${S}/ram:BillingSpecifiedPeriod/ram:EndDateTime/udt:DateTimeString`, "period.end"],
  [`${S}/ram:SpecifiedLogisticsServiceCharge/ram:Description`, "logisticsCharges[].description"],
  [`${S}/ram:SpecifiedLogisticsServiceCharge/ram:AppliedAmount`, "logisticsCharges[].amount"],
  [
    `${S}/ram:SpecifiedLogisticsServiceCharge/ram:AppliedTradeTax/ram:CategoryCode`,
    "logisticsCharges[].vat.category",
  ],
  [
    `${S}/ram:SpecifiedLogisticsServiceCharge/ram:AppliedTradeTax/ram:RateApplicablePercent`,
    "logisticsCharges[].vat.ratePercent",
  ],
  [
    `${S}/ram:SpecifiedLogisticsServiceCharge/ram:AppliedTradeTax/ram:ExemptionReason`,
    "logisticsCharges[].vatExemption.text",
  ],
  [
    `${S}/ram:SpecifiedLogisticsServiceCharge/ram:AppliedTradeTax/ram:ExemptionReasonCode`,
    "logisticsCharges[].vatExemption.code",
  ],
  [
    `${S}/ram:SpecifiedLogisticsServiceCharge/ram:AppliedTradeTax/ram:GrandTotalAmount`,
    "logisticsCharges[].grandTotal",
  ],
  [`${S}/ram:SpecifiedTradePaymentTerms/ram:Description`, "payment.terms[].description"],
  [
    `${S}/ram:SpecifiedTradePaymentTerms/ram:DueDateDateTime/udt:DateTimeString`,
    "payment.terms[].dueDate",
  ],
  [
    `${S}/ram:SpecifiedTradePaymentTerms/ram:DirectDebitMandateID`,
    "payment.terms[].mandateReference",
  ],
  [`${S}/ram:SpecifiedTradePaymentTerms/ram:PartialPaymentAmount`, "payment.terms[].partialAmount"],
  ...(["Penalty", "Discount"] as const).flatMap((kind): [string, string][] => {
    const base = `${S}/ram:SpecifiedTradePaymentTerms/ram:ApplicableTradePayment${kind}Terms`;
    const at = `payment.terms[].${kind.toLowerCase()}`;
    return [
      [`${base}/ram:BasisDateTime/udt:DateTimeString`, `${at}.basisDate`],
      [`${base}/ram:BasisPeriodMeasure`, `${at}.period.value`],
      [`${base}/ram:BasisPeriodMeasure/@unitCode`, `${at}.period.unit`],
      [`${base}/ram:BasisAmount`, `${at}.baseAmount`],
      [`${base}/ram:CalculationPercent`, `${at}.percent`],
      [`${base}/ram:Actual${kind}Amount`, `${at}.amount`],
    ];
  }),
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:LineTotalAmount`,
    "totals.lineTotal",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:ChargeTotalAmount`,
    "totals.chargeTotal",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:AllowanceTotalAmount`,
    "totals.allowanceTotal",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:TaxBasisTotalAmount`,
    "totals.taxBasisTotal",
  ],
  // BT-110 and BT-111: the same element twice, told apart by currencyID.
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:TaxTotalAmount`,
    "totals.taxTotal | taxTotalInTaxCurrency",
  ],
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:TaxTotalAmount/@currencyID`,
    "syntax: tells BT-110 from BT-111",
  ],
  [`${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:RoundingAmount`, "roundingAmount"],
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:GrandTotalAmount`,
    "totals.grandTotal",
  ],
  [`${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:TotalPrepaidAmount`, "paidAmount"],
  [
    `${S}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:DuePayableAmount`,
    "totals.duePayable",
  ],
  [`${S}/ram:SpecifiedFinancialAdjustment/ram:Reason`, "thirdPartyCharges[].reason"],
  [`${S}/ram:SpecifiedFinancialAdjustment/ram:ActualAmount`, "thirdPartyCharges[].amount"],
  [`${S}/ram:ReceivableSpecifiedTradeAccountingAccount/ram:ID`, "buyerAccountingRefs[].id"],
  [
    `${S}/ram:ReceivableSpecifiedTradeAccountingAccount/ram:TypeCode`,
    "buyerAccountingRefs[].typeCode",
  ],
  [`${S}/ram:SpecifiedAdvancePayment/ram:PaidAmount`, "advancePayments[].amount"],
  [
    `${S}/ram:SpecifiedAdvancePayment/ram:FormattedReceivedDateTime/${DATE}`,
    "advancePayments[].date",
  ],
];

/** Tax elements: path -> model path of the tax object (relative TAX_FIELDS apply below it). */
const TAXES: [string, string][] = [
  [`${LS}/ram:ApplicableTradeTax`, "lines[].vat"],
  [`${LA}/ram:NetPriceProductTradePrice/ram:IncludedTradeTax`, "lines[].netPriceTax"],
  [`${S}/ram:SpecifiedAdvancePayment/ram:IncludedTradeTax`, "advancePayments[].taxes[]"],
];

/** Allowance/charge elements: path -> model list. */
const ALLOWANCES: [string, string][] = [
  [`${S}/ram:SpecifiedTradeAllowanceCharge`, "allowancesCharges[]"],
  [`${LS}/ram:SpecifiedTradeAllowanceCharge`, "lines[].allowancesCharges[]"],
  [
    `${LA}/ram:GrossPriceProductTradePrice/ram:AppliedTradeAllowanceCharge`,
    "lines[].grossPrice.allowancesCharges[]",
  ],
];

/** One element beyond the first: the list it goes to, a fixed field, and its fields relative to it. */
export interface Overflow {
  list: string;
  set?: Record<string, string>;
  fields: [string, string][];
}

const under = (cii: string, model: string, fields: [string, string][]): [string, string][] =>
  fields.map(([c, m]) => [`${cii}/${c}`, `${model}.${m}`]);

const PRICE_FIELDS: [string, string][] = [
  ["ram:TypeCode", "typeCode"],
  ["ram:ChargeAmount", "amount"],
  ["ram:BasisQuantity", "baseQuantity.value"],
  ["ram:BasisQuantity/@unitCode", "baseQuantity.unit"],
  ...under("ram:AppliedTradeAllowanceCharge", "allowancesCharges[]", ALLOWANCE_FIELDS),
  ...under("ram:IncludedTradeTax", "tax", TAX_FIELDS),
];

/**
 * Repeatable in Extended, single in EN 16931: the first occurrence is the EN term the binding names,
 * every further one goes to the list here.
 */
export const OVERFLOW: Record<string, Overflow> = Object.fromEntries(
  (
    [
      [
        `${LA}/ram:GrossPriceProductTradePrice`,
        "lines[].additionalPrices[]",
        "gross",
        PRICE_FIELDS,
      ],
      [`${LA}/ram:NetPriceProductTradePrice`, "lines[].additionalPrices[]", "net", PRICE_FIELDS],
      [`${LS}/ram:ApplicableTradeTax`, "lines[].otherTaxes[]", undefined, TAX_FIELDS],
      [
        `${S}/ram:SpecifiedLogisticsServiceCharge/ram:AppliedTradeTax`,
        "logisticsCharges[].otherTaxes[]",
        undefined,
        TAX_FIELDS,
      ],
    ] as const
  ).map(([element, list, kind, fields]) => [
    element,
    {
      list,
      ...(kind ? { set: { kind } } : {}),
      // What the register knows below the first occurrence, and nothing else.
      fields: fields.filter(([cii]) => TERMS.some((t) => t.path === `${element}/${cii}`)),
    },
  ]),
);

/**
 * The VAT breakdown is a list; its exemption reason and tax point are repeated per group but kept
 * once per category on the invoice - the way it is written.
 * Two groups of one category that disagree are reported, never merged.
 */
export const PER_CATEGORY = `${S}/ram:ApplicableTradeTax`;

/** Rows that carry no business data: a format, a fixed code, a discriminator the reader consumes. */
const SYNTAX: [RegExp, string][] = [
  [/\/@format$/, "date format, always 102 (YYYYMMDD)"],
  [
    /ram:ApplicableHeaderTradeAgreement\/ram:AdditionalReferencedDocument\/ram:TypeCode$/,
    "916 / 50 / 130: which term the document is",
  ],
  [
    /ram:SpecifiedLineTradeSettlement\/ram:AdditionalReferencedDocument\/ram:TypeCode$/,
    "130: the line's invoiced object",
  ],
  [
    /GuidelineSpecifiedDocumentContextParameter\/ram:ID$/,
    "the profile; readInvoice returns it as `profile`",
  ],
];

const TAX_TYPE =
  /ram:(CategoryTradeTax|IncludedTradeTax|AppliedTradeTax|ApplicableTradeTax)\/ram:TypeCode$/;

function within(path: string, owners: [string, string][]): [string, string, string] | undefined {
  // The longest owner wins: a payment terms payee before the payee, a line ship-to before nothing.
  let best: [string, string, string] | undefined;
  for (const [owner, model] of owners) {
    if (path.startsWith(`${owner}/`) && (!best || owner.length > best[0].length)) {
      best = [owner, model, path.slice(owner.length + 1)];
    }
  }
  return best;
}

const lookup = (fields: [string, string][], rest: string) =>
  fields.find(([cii]) => cii === rest)?.[1];

/** The model place of one register row, or why it has none. `undefined` = not bound (a gap). */
export function bindingOf(term: Term): Binding | undefined {
  const { id, path } = term;
  for (const [pattern, reason] of SYNTAX) if (pattern.test(path)) return { syntax: reason };
  // Where the register makes the tax type a business term (an included or advance-payment tax), it is
  // bound below; everywhere else it is the fixed "VAT".
  if (term.kind === "structure" && TAX_TYPE.test(path)) return { syntax: "tax type, always VAT" };
  if (id in ADDITIONAL_BY_ID) return { path: ADDITIONAL_BY_ID[id]! };

  const direct = lookup(FIELDS, path);
  if (direct) return direct.startsWith("syntax: ") ? { syntax: direct.slice(8) } : { path: direct };

  const party = within(path, PARTIES);
  if (party) {
    const field = lookup(PARTY_FIELDS, party[2]);
    if (field?.startsWith("syntax: ")) return { syntax: field.slice(8) };
    if (field)
      return {
        path: field
          .split(" | ")
          .map((f) => `${party[1]}.${f}`)
          .join(" | "),
      };
  }
  const reference = within(path, REFERENCES);
  if (reference) {
    const field = lookup(REFERENCE_FIELDS, reference[2]);
    if (field) return { path: `${reference[1]}.${field}` };
  }
  const tax = within(path, TAXES);
  if (tax) {
    const field = lookup(TAX_FIELDS, tax[2]);
    if (field) return { path: `${tax[1]}.${field}` };
  }
  const allowance = within(path, ALLOWANCES);
  if (allowance) {
    const field = lookup(ALLOWANCE_FIELDS, allowance[2]);
    if (field) return { path: `${allowance[1]}.${field}` };
  }
  return undefined;
}

/**
 * True for the rows that carry data: the register's terms, and any other row with no ELEMENT below
 * it - an element holding text may still carry attributes (a GlobalID and its schemeID), and a few
 * leaves are numbered as a group (BG-20-1, the ChargeIndicator).
 */
export function carriesData(term: Term): boolean {
  if (term.kind === "term" || term.kind === "attribute") return true;
  return !HOLDS_ELEMENTS.has(term.path);
}

/** Every path with an element below it, from one pass over the register: asked per row, it is a cubic load. */
const HOLDS_ELEMENTS: ReadonlySet<string> = new Set(
  TERMS.flatMap(({ path }) => {
    const above: string[] = [];
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      if (path[i + 1] !== "@") above.push(path.slice(0, i));
    }
    return above;
  }),
);

const repeats = (term: Term) => /\.\.(n|[2-9])$/.test(term.cardinality);

/**
 * An element that may occur twice and holds two terms told apart by an attribute (VAT id / tax number
 * by schemeID, BT-110 / BT-111 by currencyID) is two fields, not a list.
 */
function toldApart(term: Term): boolean {
  const under = TERMS.filter(
    (o) => carriesData(o) && (o.path === term.path || o.path.startsWith(`${term.path}/`)),
  );
  return term.cardinality.endsWith("..2") && new Set(under.map((o) => o.path)).size < under.length;
}

/**
 * The CII elements that are a list in the model: each occurrence is one list entry. A model path has
 * one `[]` per such element above its term, in order.
 */
export const LIST_ELEMENTS: ReadonlySet<string> = new Set(
  TERMS.filter((t) => repeats(t) && !(t.path in OVERFLOW) && !toldApart(t)).map((t) => t.path),
);

/** Every bound data row by its CII path. Rows that share a path share a model path, except the header AdditionalReferencedDocument's. */
export const BINDINGS: ReadonlyMap<string, { term: Term; binding: Binding }[]> = (() => {
  const map = new Map<string, { term: Term; binding: Binding }[]>();
  for (const term of TERMS) {
    if (!carriesData(term)) continue;
    const binding = bindingOf(term);
    if (binding) map.set(term.path, [...(map.get(term.path) ?? []), { term, binding }]);
  }
  return map;
})();

/** Elements that occur twice for two terms told apart by an attribute: occurrence = which term. */
export const TOLD_APART: ReadonlySet<string> = new Set(
  TERMS.filter((t) => repeats(t) && toldApart(t)).map((t) => t.path),
);

/**
 * "a | b" - two terms on one element - is told apart by an attribute: the VAT id and the tax number
 * by schemeID, BT-110 and BT-111 by currencyID. `values[i]` names option i; a currency is the
 * invoice's own (BT-5 / BT-6).
 */
export const DISCRIMINATORS: readonly {
  suffix: string;
  attribute: string;
  values: readonly string[];
  currency?: boolean;
}[] = [
  { suffix: "/ram:SpecifiedTaxRegistration/ram:ID", attribute: "schemeID", values: ["VA", "FC"] },
  {
    suffix: "/ram:TaxTotalAmount",
    attribute: "currencyID",
    values: ["currency", "taxCurrency"],
    currency: true,
  },
];

export const discriminatorOf = (path: string) =>
  DISCRIMINATORS.find((d) => path.endsWith(d.suffix));

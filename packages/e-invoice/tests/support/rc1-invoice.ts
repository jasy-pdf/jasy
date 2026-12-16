// An invoice exactly as 1.0.0-rc.1 took it, every field that moved in rc.2 set. FROZEN: it is the
// user code that must keep getting a clear answer, so it is never edited to fit the model.
// `tests/fixtures/rc1/` holds what rc.1 wrote for it.

const pdf = new Uint8Array([37, 80, 68, 70]);

export const rc1Invoice = {
  number: "RC1-0001",
  issueDate: "2026-09-09",
  currency: "EUR",
  dueDate: "2026-10-09",
  buyerReference: "04011000-12345-67",
  purchaseOrderRef: "PO-77",
  salesOrderRef: "SO-12",
  contractRef: "CON-3",
  projectRef: "PRJ-9",
  tenderRef: "TND-1",
  objectRef: "OBJ-5",
  buyerAccountingRef: "KST-4711",
  notes: ["Thank you for your order.", "Second note."],
  noteSubjectCode: "AAI",
  precedingInvoices: [{ number: "RC1-0000", issueDate: "2026-08-01" }],
  supportingDocuments: [
    {
      reference: "TS-1",
      description: "Timesheet",
      file: { content: pdf, mimeType: "application/pdf", filename: "timesheet.pdf" },
    },
  ],
  seller: {
    name: "Northwind GmbH",
    identifier: "4000001000005",
    vatId: "DE265013614",
    legalRegistrationId: "HRB 12345",
    additionalLegalInfo: "Managing director: A. Schmidt",
    electronicAddress: "billing@northwind.de",
    address: { line1: "Hauptstrasse 1", city: "Berlin", postCode: "10115", country: "DE" },
    contact: { name: "A. Schmidt", phone: "+49 30 123456", email: "billing@northwind.de" },
  },
  buyer: {
    name: "Globex GmbH",
    identifier: "4000001000012",
    legalRegistrationId: "HRB 54321",
    electronicAddress: "ap@globex.de",
    address: { line1: "Marktplatz 2", city: "Munich", postCode: "80331", country: "DE" },
    contact: { name: "B. Weber", phone: "+49 89 654321", email: "ap@globex.de" },
  },
  delivery: {
    date: "2026-09-01",
    recipientName: "Globex Warehouse",
    locationId: "4000001000029",
    address: { line1: "Lagerweg 3", city: "Munich", postCode: "80339", country: "DE" },
  },
  payeeName: "Northwind Factoring",
  payeeIdentifier: "4000001000036",
  payeeLegalRegistrationId: "HRB 99999",
  lines: [
    {
      name: "Consulting",
      quantity: 8,
      unit: "HUR",
      netUnitPrice: 120,
      vat: { category: "S", ratePercent: 19 },
      standardItemId: "4006381333931",
      note: "On site",
      objectRef: "DEV-1",
      orderLineRef: "10",
      buyerAccountingRef: "KST-4712",
      allowancesCharges: [
        { isCharge: false, amount: 60, reason: "Loyalty", vat: { category: "S", ratePercent: 19 } },
      ],
    },
  ],
  payment: {
    meansCode: "58",
    meansText: "SEPA credit transfer",
    reference: "RC1-0001",
    iban: "DE89370400440532013000",
    accountName: "Northwind GmbH",
    bic: "COBADEFFXXX",
    terms: "Payable within 30 days.",
    cashDiscounts: [{ days: 14, percent: 2 }],
    directDebit: {
      mandateReference: "MANDATE-1",
      creditorId: "DE98ZZZ09999999999",
      debitedIban: "DE02120300000000202051",
    },
  },
};

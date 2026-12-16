// `rc1-invoice.ts` moved field by field as the rc.2 table says (`src/migration.ts`), and nothing else.
import type { Invoice } from "../../src/invoice.ts";

const pdf = new Uint8Array([37, 80, 68, 70]);

export const rc1Migrated: Invoice = {
  number: "RC1-0001",
  issueDate: "2026-09-09",
  currency: "EUR",
  buyerReference: "04011000-12345-67",
  purchaseOrder: { id: "PO-77" },
  salesOrder: { id: "SO-12" },
  contract: { id: "CON-3" },
  project: { id: "PRJ-9" },
  tenders: [{ id: "TND-1" }],
  invoicedObjects: [{ id: "OBJ-5" }],
  buyerAccountingRefs: [{ id: "KST-4711" }],
  notes: [
    { text: "Thank you for your order.", subjectCode: "AAI" },
    { text: "Second note.", subjectCode: "AAI" },
  ],
  precedingInvoices: [{ id: "RC1-0000", issueDate: "2026-08-01" }],
  supportingDocuments: [
    {
      id: "TS-1",
      name: "Timesheet",
      file: { content: pdf, mimeType: "application/pdf", filename: "timesheet.pdf" },
    },
  ],
  seller: {
    name: "Northwind GmbH",
    identifiers: [{ id: "4000001000005" }],
    vatId: "DE265013614",
    legalRegistration: { id: "HRB 12345" },
    description: "Managing director: A. Schmidt",
    electronicAddress: { id: "billing@northwind.de", scheme: "EM" },
    address: { line1: "Hauptstrasse 1", city: "Berlin", postCode: "10115", country: "DE" },
    contacts: [{ name: "A. Schmidt", phone: "+49 30 123456", email: "billing@northwind.de" }],
  },
  buyer: {
    name: "Globex GmbH",
    identifiers: [{ id: "4000001000012" }],
    legalRegistration: { id: "HRB 54321" },
    electronicAddress: { id: "ap@globex.de", scheme: "EM" },
    address: { line1: "Marktplatz 2", city: "Munich", postCode: "80331", country: "DE" },
    contacts: [{ name: "B. Weber", phone: "+49 89 654321", email: "ap@globex.de" }],
  },
  delivery: {
    date: "2026-09-01",
    shipTo: {
      name: "Globex Warehouse",
      identifiers: [{ id: "4000001000029" }],
      address: { line1: "Lagerweg 3", city: "Munich", postCode: "80339", country: "DE" },
    },
  },
  payee: {
    name: "Northwind Factoring",
    identifiers: [{ id: "4000001000036" }],
    legalRegistration: { id: "HRB 99999" },
  },
  lines: [
    {
      name: "Consulting",
      quantity: 8,
      unit: "HUR",
      netUnitPrice: 120,
      vat: { category: "S", ratePercent: 19 },
      standardItemId: { id: "4006381333931", scheme: "0160" },
      notes: [{ text: "On site" }],
      objectRefs: [{ id: "DEV-1" }],
      purchaseOrder: { lineId: "10" },
      buyerAccountingRefs: [{ id: "KST-4712" }],
      allowancesCharges: [{ isCharge: false, amount: 60, reason: "Loyalty" }],
    },
  ],
  payment: {
    means: [
      {
        code: "58",
        text: "SEPA credit transfer",
        account: { iban: "DE89370400440532013000", name: "Northwind GmbH", bic: "COBADEFFXXX" },
        debitedAccount: { iban: "DE02120300000000202051" },
      },
    ],
    reference: "RC1-0001",
    creditorId: "DE98ZZZ09999999999",
    terms: [
      {
        dueDate: "2026-10-09",
        description: "Payable within 30 days.",
        cashDiscounts: [{ days: 14, percent: 2 }],
        mandateReference: "MANDATE-1",
      },
    ],
  },
};

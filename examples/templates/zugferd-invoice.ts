// A ZUGFeRD / Factur-X e-invoice: a typed EN-16931 Invoice in -> a conformant PDF/A-3 with the
// CII XML embedded out. Totals + the VAT breakdown are computed by the generator, so the business
// rules that check the arithmetic hold by construction. Rendered via @jasy/e-invoice (not renderToBytes);
// the harness writes both the .pdf and the .xml.
import type { Invoice } from "@jasy/e-invoice";

const invoice: Invoice = {
  number: "RE-2026-0142",
  issueDate: "2026-06-20",
  currency: "EUR",
  buyerReference: "PO-99213",
  notes: [
    {
      text: "Thank you for your business. Conformant ZUGFeRD invoice generated with @jasy/e-invoice.",
    },
  ],

  seller: {
    name: "Muster Studio GmbH",
    vatId: "DE123456789",
    legalRegistration: { id: "HRB 12345 B" },
    electronicAddress: { id: "rechnung@muster-studio.de", scheme: "EM" },
    address: { line1: "Hauptstraße 1", postCode: "10115", city: "Berlin", country: "DE" },
    contacts: [
      { name: "Erika Muster", phone: "+49 30 1234567", email: "kontakt@muster-studio.de" },
    ],
  },

  buyer: {
    name: "Beispiel Kunde AG",
    vatId: "DE987654321",
    address: { line1: "Marienplatz 1", postCode: "80331", city: "München", country: "DE" },
  },

  lines: [
    {
      id: "1",
      name: "Brand identity workshop",
      quantity: 2,
      unit: "HUR",
      netUnitPrice: 680,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      id: "2",
      name: "Logo design, primary and variants",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 1450,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      id: "3",
      name: "Design system in Figma",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 1680,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      id: "4",
      name: "Frontend implementation",
      quantity: 8,
      unit: "HUR",
      netUnitPrice: 95,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      id: "5",
      name: "Deployment and CI setup",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 420,
      vat: { category: "S", ratePercent: 19 },
    },
  ],

  payment: {
    means: [
      {
        code: "58", // SEPA credit transfer
        account: {
          iban: "DE02120300000000202051",
          bic: "BYLADEM1001",
          name: "Muster Studio GmbH",
        },
      },
    ],
    terms: [{ dueDate: "2026-07-04", description: "Zahlbar innerhalb 14 Tagen netto." }],
  },
};

export const zugferd = { invoice, options: { profile: "en16931" as const } };

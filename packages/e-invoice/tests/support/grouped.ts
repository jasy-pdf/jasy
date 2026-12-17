import type { Invoice } from "../../src/invoice.ts";

/**
 * A Factur-X Extended invoice with group lines (BT-X-8 GROUP): a kit, a set inside it, a plain line
 * beside them and a logistics charge (BG-X-42). Only the detail lines are billed; a group states the
 * sum below it. The figures in `groupedTotals` were added up by hand, never with the code under test.
 */
export const groupedInvoice: Invoice = {
  number: "RE-2027-0042",
  issueDate: "2027-03-01",
  currency: "EUR",
  delivery: { date: "2027-02-27" },
  seller: {
    name: "Muster GmbH",
    vatId: "DE123456789",
    electronicAddress: { id: "rechnung@muster.de", scheme: "EM" },
    address: { line1: "Hauptstraße 1", city: "Berlin", postCode: "10115", country: "DE" },
  },
  buyer: {
    name: "Kunde AG",
    address: { line1: "Marktplatz 2", city: "München", postCode: "80331", country: "DE" },
  },
  lines: [
    // A group needs no quantity, price or VAT: it is the sum of what it holds.
    { id: "1", name: "Office starter kit" },
    {
      id: "1.1",
      parentId: "1",
      name: "Desk lamp",
      quantity: 2,
      unit: "H87",
      netUnitPrice: 25,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      id: "1.2",
      parentId: "1",
      name: "Notebook",
      quantity: 10,
      unit: "H87",
      netUnitPrice: 3,
      vat: { category: "S", ratePercent: 7 },
    },
    { id: "1.3", parentId: "1", name: "Cable set" },
    // 3 x 1.505 = 4.515 -> 4.52, rounded once per line.
    {
      id: "1.3.1",
      parentId: "1.3",
      name: "Cable",
      quantity: 3,
      unit: "H87",
      netUnitPrice: 1.505,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      id: "1.3.2",
      parentId: "1.3",
      name: "Adapter",
      quantity: 1,
      unit: "H87",
      netUnitPrice: 7.25,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      id: "2",
      name: "Delivery planning",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 40,
      vat: { category: "S", ratePercent: 19 },
    },
  ],
  logisticsCharges: [
    { description: "Freight", amount: 4.9, vat: { category: "S", ratePercent: 19 } },
  ],
  payment: {
    means: [{ code: "58", account: { iban: "DE02120300000000202051" } }],
    terms: [{ description: "Payable within 30 days.", dueDate: "2027-03-31" }],
  },
};

export const groupedTotals = {
  // Per line, in order: kit, lamp, notebook, cable set, cable, adapter, planning.
  lineNets: ["91.77", "50.00", "30.00", "11.77", "4.52", "7.25", "40.00"],
  statusReasonCodes: ["GROUP", "DETAIL", "DETAIL", "GROUP", "DETAIL", "DETAIL", undefined],
  lineTotal: "131.77", // details only: 50 + 30 + 4.52 + 7.25 + 40
  chargeTotal: "4.90", // the freight
  taxBasisTotal: "136.67",
  vatBreakdown: [
    // 50 + 4.52 + 7.25 + 40 + 4.90 = 106.67, 19 % = 20.2673
    { category: "S", ratePercent: 19, taxableAmount: "106.67", taxAmount: "20.27" },
    { category: "S", ratePercent: 7, taxableAmount: "30.00", taxAmount: "2.10" },
  ],
  taxTotal: "22.37",
  grandTotal: "159.04",
  duePayable: "159.04",
};

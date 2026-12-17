// Invoice-template localisation: the visible LABELS (template chrome) plus locale-aware number,
// currency and date formatting. The invoice DATA (names, item texts, addresses) is never translated -
// it stays in whatever language the user supplied. Formatting uses the built-in `Intl` API (ECMA-402,
// no dependency). Default locale is `de` (ZUGFeRD is a German standard / German-market-first).

import { toDecimalString, type Decimal } from "@jasy/decy";
import { precise } from "./money.ts";

export type Locale = "de" | "en" | "fr";

/** Every label the default template draws. A custom language = supply a full `InvoiceLabels`. */
export interface InvoiceLabels {
  invoice: string;
  creditNote: string;
  position: string;
  description: string;
  quantity: string;
  unitPrice: string;
  vat: string;
  amount: string;
  subtotal: string;
  allowance: string;
  charge: string;
  netTotal: string;
  plusVat: string;
  grandTotal: string;
  alreadyPaid: string;
  /** BT-114 - the deliberate cent that makes the payable a round figure. */
  rounding: string;
  /** The scalar references that only exist to be quoted back (BT-11, BT-14, BT-17…BT-19, …). */
  salesOrderNumber: string;
  projectReference: string;
  tenderReference: string;
  objectReference: string;
  accountingReference: string;
  partyIdentifier: string;
  deliveryLocation: string;
  orderLine: string;
  originCountry: string;
  /** BT-158 / BG-32 - what the item is classified as, and its attributes. */
  classification: string;
  /** BT-148 - the price before the price discount (BT-147). */
  grossPrice: string;
  /** BT-16 / BT-15 - the despatch and receiving advice this invoice refers to. */
  despatchAdvice: string;
  receivingAdvice: string;
  /** BG-11 - who settles the seller's VAT in the buyer's country. */
  taxRepresentative: string;
  /** BT-7, or BT-8: what the tax point is, as one of the three UNTDID 2005 codes EN 16931 allows. */
  taxPoint: string;
  taxPointCodes: Record<"3" | "35" | "432", string>;
  /** BG-18 */
  card: string;
  /** BT-111 - the VAT total in the accounting currency, when that is a different one. */
  vatIn: string;
  amountDue: string;
  payment: string;
  payableBy: string;
  bankDetails: string;
  /** BT-84 when it is not an IBAN. */
  accountNumber: string;
  remittance: string;
  invoiceNumber: string;
  invoiceDate: string;
  deliveryDate: string;
  servicePeriod: string;
  dueDate: string;
  customerReference: string;
  orderNumber: string;
  contractReference: string;
  buyerVatId: string;
  deliverTo: string;
  payee: string;
  paymentMeans: string;
  cashDiscount: string;
  cashDiscountUntil: string;
  /** Joins a rate to its base: "10 % <percentOf> 1.000,00 EUR". */
  percentOf: string;
  /** BG-3 - which invoice this one corrects or credits. */
  precedingInvoice: string;
  /** BG-24 - the extra documents that came with the invoice. */
  attachments: string;
  /** BG-19 - SEPA direct debit. */
  directDebit: string;
  mandateReference: string;
  creditorId: string;
  debitedAccount: string;
  itemNumber: string;
  perQuantity: string;
  page: string;
  pageOf: string;
  contactPerson: string;
  email: string;
  vatBreakdown: string;
  taxableBase: string;
  taxAmount: string;
  amountsIn: string;
  vatId: string;
  taxNumber: string;
  registration: string;
  phone: string;
}

const de: InvoiceLabels = {
  invoice: "Rechnung",
  creditNote: "Gutschrift",
  position: "Pos",
  description: "Beschreibung",
  quantity: "Menge",
  unitPrice: "Einzelpreis",
  vat: "USt",
  amount: "Betrag",
  subtotal: "Summe Positionen",
  allowance: "abzgl. Nachlass",
  charge: "zzgl. Zuschlag",
  netTotal: "Nettobetrag",
  plusVat: "zzgl. USt",
  grandTotal: "Gesamtbetrag",
  alreadyPaid: "bereits gezahlt",
  rounding: "Rundung",
  salesOrderNumber: "Auftragsnummer",
  projectReference: "Projekt",
  tenderReference: "Vergabenummer",
  objectReference: "Objekt",
  accountingReference: "Kostenstelle",
  partyIdentifier: "Kennung",
  deliveryLocation: "Lieferort-Nr.",
  orderLine: "Bestellposition",
  originCountry: "Ursprungsland",
  classification: "Klassifikation",
  grossPrice: "Bruttopreis",
  despatchAdvice: "Versandanzeige",
  receivingAdvice: "Wareneingangsmeldung",
  taxRepresentative: "Steuerlicher Vertreter",
  taxPoint: "Steuerzeitpunkt",
  taxPointCodes: { "3": "Rechnungsdatum", "35": "Lieferdatum", "432": "Zahlungsdatum" },
  card: "Zahlungskarte",
  vatIn: "USt in",
  amountDue: "Zahlbetrag",
  payment: "Zahlung",
  payableBy: "Zahlbar bis",
  bankDetails: "Bankverbindung",
  accountNumber: "Kontonr.",
  remittance: "Verwendungszweck",
  invoiceNumber: "Rechnungsnummer",
  invoiceDate: "Rechnungsdatum",
  deliveryDate: "Lieferdatum",
  servicePeriod: "Leistungszeitraum",
  dueDate: "Fälligkeit",
  customerReference: "Kundenreferenz",
  orderNumber: "Bestellnummer",
  contractReference: "Vertragsnummer",
  buyerVatId: "USt-IdNr. Kunde",
  deliverTo: "Lieferanschrift",
  payee: "Zahlungsempfänger",
  paymentMeans: "Zahlungsart",
  cashDiscount: "Skonto",
  cashDiscountUntil: "bei Zahlung bis",
  percentOf: "von",
  precedingInvoice: "Bezug auf Rechnung",
  attachments: "Anlagen",
  directDebit: "SEPA-Lastschrift",
  mandateReference: "Mandatsreferenz",
  creditorId: "Gläubiger-ID",
  debitedAccount: "Belastetes Konto",
  itemNumber: "Art.-Nr.",
  perQuantity: "je",
  page: "Seite",
  pageOf: "von",
  contactPerson: "Ansprechpartner",
  email: "E-Mail",
  vatBreakdown: "Steueraufschlüsselung",
  taxableBase: "Netto",
  taxAmount: "Steuer",
  amountsIn: "Alle Beträge in",
  vatId: "USt-IdNr",
  taxNumber: "Steuernr",
  registration: "Reg.",
  phone: "Tel.",
};

const en: InvoiceLabels = {
  invoice: "Invoice",
  creditNote: "Credit note",
  position: "No.",
  description: "Description",
  quantity: "Qty",
  unitPrice: "Unit price",
  vat: "VAT",
  amount: "Amount",
  subtotal: "Subtotal",
  allowance: "less discount",
  charge: "plus surcharge",
  netTotal: "Net amount",
  plusVat: "plus VAT",
  grandTotal: "Total",
  alreadyPaid: "already paid",
  rounding: "Rounding",
  salesOrderNumber: "Sales order",
  projectReference: "Project",
  tenderReference: "Tender",
  objectReference: "Object",
  accountingReference: "Cost centre",
  partyIdentifier: "Identifier",
  deliveryLocation: "Location no.",
  orderLine: "Order line",
  originCountry: "Country of origin",
  classification: "Classification",
  grossPrice: "Gross price",
  despatchAdvice: "Despatch advice",
  receivingAdvice: "Receiving advice",
  taxRepresentative: "Tax representative",
  taxPoint: "Tax point",
  taxPointCodes: { "3": "Invoice date", "35": "Delivery date", "432": "Date of payment" },
  card: "Payment card",
  vatIn: "VAT in",
  amountDue: "Amount due",
  payment: "Payment",
  payableBy: "Payable by",
  bankDetails: "Bank details",
  accountNumber: "Account no.",
  remittance: "Reference",
  invoiceNumber: "Invoice no.",
  invoiceDate: "Invoice date",
  deliveryDate: "Delivery date",
  servicePeriod: "Service period",
  dueDate: "Due date",
  customerReference: "Customer reference",
  orderNumber: "Order no.",
  contractReference: "Contract reference",
  buyerVatId: "Buyer VAT ID",
  deliverTo: "Delivery address",
  payee: "Payee",
  paymentMeans: "Payment method",
  cashDiscount: "Early payment discount",
  cashDiscountUntil: "if paid by",
  percentOf: "of",
  precedingInvoice: "Refers to invoice",
  attachments: "Attachments",
  directDebit: "SEPA direct debit",
  mandateReference: "Mandate reference",
  creditorId: "Creditor ID",
  debitedAccount: "Debited account",
  itemNumber: "Item no.",
  perQuantity: "per",
  page: "Page",
  pageOf: "of",
  contactPerson: "Contact",
  email: "Email",
  vatBreakdown: "VAT breakdown",
  taxableBase: "Net",
  taxAmount: "Tax",
  amountsIn: "All amounts in",
  vatId: "VAT ID",
  taxNumber: "Tax no.",
  registration: "Reg.",
  phone: "Tel.",
};

const fr: InvoiceLabels = {
  invoice: "Facture",
  creditNote: "Avoir",
  position: "N°",
  description: "Description",
  quantity: "Qté",
  unitPrice: "Prix unitaire",
  vat: "TVA",
  amount: "Montant",
  subtotal: "Sous-total",
  allowance: "remise",
  charge: "majoration",
  netTotal: "Total HT",
  plusVat: "TVA",
  grandTotal: "Total TTC",
  alreadyPaid: "déjà payé",
  rounding: "Arrondi",
  salesOrderNumber: "Numéro de commande",
  projectReference: "Projet",
  tenderReference: "Appel d'offres",
  objectReference: "Objet",
  accountingReference: "Centre de coûts",
  partyIdentifier: "Identifiant",
  deliveryLocation: "N° de lieu",
  orderLine: "Ligne de commande",
  originCountry: "Pays d'origine",
  classification: "Classification",
  grossPrice: "Prix brut",
  despatchAdvice: "Avis d'expédition",
  receivingAdvice: "Avis de réception",
  taxRepresentative: "Représentant fiscal",
  taxPoint: "Fait générateur de la TVA",
  taxPointCodes: { "3": "Date de facture", "35": "Date de livraison", "432": "Date de paiement" },
  card: "Carte de paiement",
  vatIn: "TVA en",
  amountDue: "Net à payer",
  payment: "Paiement",
  payableBy: "À payer avant le",
  bankDetails: "Coordonnées bancaires",
  accountNumber: "N° de compte",
  remittance: "Référence",
  invoiceNumber: "N° de facture",
  invoiceDate: "Date de facture",
  deliveryDate: "Date de livraison",
  servicePeriod: "Période de prestation",
  dueDate: "Échéance",
  customerReference: "Référence client",
  orderNumber: "N° de commande",
  contractReference: "Référence du contrat",
  buyerVatId: "N° TVA client",
  deliverTo: "Adresse de livraison",
  payee: "Bénéficiaire",
  paymentMeans: "Mode de paiement",
  cashDiscount: "Escompte",
  cashDiscountUntil: "si payé avant le",
  percentOf: "de",
  precedingInvoice: "Se rapporte à la facture",
  attachments: "Pièces jointes",
  directDebit: "Prélèvement SEPA",
  mandateReference: "Référence du mandat",
  creditorId: "Identifiant créancier",
  debitedAccount: "Compte débité",
  itemNumber: "Réf. article",
  perQuantity: "par",
  page: "Page",
  pageOf: "sur",
  contactPerson: "Interlocuteur",
  email: "E-mail",
  vatBreakdown: "Détail de la TVA",
  taxableBase: "Net",
  taxAmount: "Taxe",
  amountsIn: "Tous les montants en",
  vatId: "N° TVA",
  taxNumber: "N° fiscal",
  registration: "Immatriculation",
  phone: "Tél.",
};

const DICTIONARIES: Record<Locale, InvoiceLabels> = { de, en, fr };
const LOCALE_TAG: Record<Locale, string> = { de: "de-DE", en: "en-US", fr: "fr-FR" };

/** The label set for a locale, with optional per-key overrides merged on top. */
export function resolveLabels(
  locale: Locale = "de",
  overrides?: Partial<InvoiceLabels>,
): InvoiceLabels {
  return { ...DICTIONARIES[locale], ...overrides };
}

/** Locale-aware formatters for the amounts, percentages and dates the template prints. */
export interface Formatters {
  /** A currency amount, e.g. de → "1.234,56 €", en → "€1,234.56". */
  money(value: Decimal): string;
  /** A unit price: like `money`, but with every decimal it has ("1,505 €"). */
  price(value: Decimal): string;
  /**
   * The same, in a currency that is NOT the document's - only BT-111 needs this. `money` binds
   * the document currency at construction, and `number` drops the second decimal, which on a
   * tax figure reads as a typo.
   */
  moneyIn(value: Decimal, currency: string): string;
  /** A plain number, e.g. a quantity. */
  number(n: number): string;
  /** A VAT rate given in percent (19 → de "19 %", en "19%"). */
  percent(ratePercent: number): string;
  /** An ISO date "YYYY-MM-DD" in the locale's short form (UTC, so no timezone drift). */
  date(iso: string): string;
  /** The currency spelled out in the invoice language, e.g. "Euro" - BT-5 as a word, not a code. */
  currencyName(): string;
  /**
   * A service period (BG-14/BG-26) for the eye. One covering exactly one whole calendar month reads
   * AS that month ("Juni 2026") - the form §31 Abs. 4 UStDV allows in place of a day. The XML is
   * untouched and keeps both ends, which is what BT-73/BT-74 require.
   */
  period(start: string, end: string): string;
}

export function makeFormatters(locale: Locale = "de", currency: string): Formatters {
  const tag = LOCALE_TAG[locale];
  // Intl formats decimal TEXT exactly; handing it a number would round the float again.
  const text = (value: Decimal) => toDecimalString(value) as `${number}`;
  const money = new Intl.NumberFormat(tag, { style: "currency", currency });
  const price = new Intl.NumberFormat(tag, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    // A price keeps every decimal it was stated with (money.ts unitPrice).
    maximumFractionDigits: 20,
  });
  // A quantity or a rate keeps the decimals the XML writes (money.ts PRECISION), so paper and XML agree.
  const number = new Intl.NumberFormat(tag, { maximumFractionDigits: 20 });
  const percent = new Intl.NumberFormat(tag, {
    style: "unit",
    unit: "percent",
    maximumFractionDigits: 20,
  });
  const date = new Intl.DateTimeFormat(tag, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "UTC",
  });
  const month = new Intl.DateTimeFormat(tag, { year: "numeric", month: "long", timeZone: "UTC" });
  const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
  // Intl knows the names in every locale; a table of our own would be one more thing to keep right.
  const currencyNames = new Intl.DisplayNames([tag], { type: "currency" });
  return {
    money: (value) => money.format(text(value)),
    price: (value) => price.format(text(value)),
    moneyIn: (value, other) =>
      new Intl.NumberFormat(tag, { style: "currency", currency: other }).format(text(value)),
    number: (n) => number.format(text(precise(n))),
    percent: (ratePercent) => percent.format(text(precise(ratePercent))),
    date: (iso) => date.format(utc(iso)),
    currencyName: () => currencyNames.of(currency) ?? currency,
    period: (start, end) =>
      wholeMonth(start, end)
        ? month.format(utc(start))
        : `${date.format(utc(start))} - ${date.format(utc(end))}`,
  };
}

/** Whether a period is exactly one calendar month, start to end - the case that reads as "Juni 2026". */
function wholeMonth(start: string, end: string): boolean {
  const [startYear, startMonth, startDay] = start.split("-").map(Number);
  const [endYear, endMonth, endDay] = end.split("-").map(Number);
  // Day 0 of the FOLLOWING month is the last day of this one; `endMonth` is 1-based, so as a 0-based
  // index it already names the following month.
  const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  return startYear === endYear && startMonth === endMonth && startDay === 1 && endDay === lastDay;
}

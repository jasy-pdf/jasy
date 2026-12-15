// The invoice as a whole - what renderZugferd writes and readInvoice returns. One model for both:
// every business term of EN 16931, XRechnung and Factur-X EXTENDED has its place here, at the
// cardinality the widest of them allows, so nothing read is ever lost. The writer writes what its
// profile can carry and names what it cannot.
//
// Provide inputs, we compute the maths: line net amounts, the totals and the VAT breakdown are
// derived (`compute.ts`). `totals` and a line's `totals` hold what a FILE states; the writer checks
// its own figures against them rather than taking them over.

import type { AllowanceCharge } from "./allowance-charge.ts";
import type {
  CurrencyCode,
  DocumentReference,
  Identifier,
  IsoDate,
  Note,
  Party,
  Period,
  PostalAddress,
} from "./common.ts";
import type { AccountingReference, DeliveryTerms, InvoiceLine } from "./line.ts";
import type {
  AdvancePayment,
  LogisticsCharge,
  Payment,
  ThirdPartyCharge,
  ThirdPartyPayment,
} from "./payment.ts";
import type { VatBreakdown, VatCategory, VatExemptionReason } from "./tax.ts";

/**
 * Invoice type code (UNTDID 1001), e.g. `380` commercial invoice, `381` credit note, `384` corrected
 * invoice, `389` self-billed invoice, `326` partial invoice, `875` partial construction invoice.
 */
export type InvoiceTypeCode = number;

/** The seller (BG-4): a party with a name and an address. */
export interface Seller extends Party {
  /** Registered legal name (BT-27). */
  name: string;
  address: PostalAddress;
}

/** The buyer (BG-7): a party with a name and an address. */
export interface Buyer extends Party {
  /** Legal name (BT-44). */
  name: string;
  address: PostalAddress;
}

/** Where and when the goods or services were delivered (BG-13). */
export interface Delivery {
  /** Actual delivery date (BT-72). */
  date?: IsoDate;
  /** The party delivered to: name (BT-70), location id (BT-71), address (BG-15). */
  shipTo?: Party;
  /** The final recipient, when goods pass through the ship-to party (Extended). */
  ultimateShipTo?: Party;
  shipFrom?: Party;
  /** Modes of transport (UNECE Rec 19, Extended). */
  transportModeCodes?: string[];
  /** Despatch advice (BT-16). */
  despatchAdvice?: DocumentReference;
  /** Receiving advice (BT-15). */
  receivingAdvice?: DocumentReference;
  deliveryNote?: DocumentReference;
}

/** The exchange rate for the VAT accounting currency (Extended). */
export interface CurrencyExchange {
  sourceCurrency: CurrencyCode;
  targetCurrency: CurrencyCode;
  rate: number;
  date?: IsoDate;
}

/** The document totals as a file states them (BG-22, BG-23). The writer computes its own. */
export interface StatedTotals {
  /** Sum of line net amounts (BT-106). */
  lineTotal?: number;
  /** Sum of document-level allowances (BT-107). */
  allowanceTotal?: number;
  /** Sum of document-level charges (BT-108). */
  chargeTotal?: number;
  /** Total without VAT (BT-109). */
  taxBasisTotal?: number;
  /** Total VAT (BT-110). */
  taxTotal?: number;
  /** Total with VAT (BT-112). */
  grandTotal?: number;
  /** Amount due for payment (BT-115). */
  duePayable?: number;
  vatBreakdown?: VatBreakdown[];
}

/** An invoice (EN 16931). The single input to `renderZugferd` and the result of `readInvoice`. */
export interface Invoice {
  /** Invoice number (BT-1). */
  number: string;
  /** Issue date (BT-2). */
  issueDate: IsoDate;
  /** Invoice type code (BT-3), default `380`. */
  type?: InvoiceTypeCode;
  /** Document currency (BT-5). */
  currency: CurrencyCode;
  /** The currency VAT is accounted in, when it differs (BT-6). */
  taxCurrency?: CurrencyCode;
  /**
   * The total VAT in `taxCurrency` (BT-111). Never derived: which exchange rate applies is a tax
   * question, and inventing one would put a number on the invoice nobody chose.
   */
  taxTotalInTaxCurrency?: number;
  currencyExchange?: CurrencyExchange;
  /** Business process (BT-23), e.g. a Peppol process id. */
  businessProcess?: string;
  /** The document's own title, e.g. "Rechnung" (Extended). */
  documentName?: string;
  /** Language of the document (ISO 639-1, Extended). */
  language?: string;
  /** A test document, not a real invoice (Extended). */
  isTest?: boolean;
  /** A copy of an invoice already sent (Extended). */
  isCopy?: boolean;
  /** The date the invoice is contractually due (Extended). */
  contractualDueDate?: IsoDate;
  notes?: Note[];

  /** Buyer reference (BT-10) - for German B2G the Leitweg-ID, mandatory there. */
  buyerReference?: string;
  /** The seller's own reference for the invoice (Extended). */
  sellerReference?: string;
  seller: Seller;
  buyer: Buyer;
  /** The seller's tax representative (BG-11). */
  sellerTaxRepresentative?: Party;
  buyerTaxRepresentative?: Party;
  salesAgent?: Party;
  buyerAgent?: Party;
  productEndUser?: Party;
  /** Who issues the invoice, when it is not the seller (Extended). */
  invoicer?: Party;
  /** Who receives the invoice, when it is not the buyer (Extended). */
  invoicee?: Party;
  /** Who is paid, when it is not the seller (BG-10). */
  payee?: Party;
  payer?: Party;

  /** The seller's order number (BT-14). */
  salesOrder?: DocumentReference;
  /** The buyer's purchase order (BT-13). */
  purchaseOrder?: DocumentReference;
  quotation?: DocumentReference;
  /** Contract (BT-12). */
  contract?: DocumentReference;
  /** Project (BT-11): its id, and its name. */
  project?: { id: string; name?: string };
  /** Tender or lot references (BT-17). */
  tenders?: DocumentReference[];
  /** What is invoiced, when it is a thing: a meter, a subscription (BT-18). */
  invoicedObjects?: (Identifier & { issueDate?: IsoDate })[];
  ultimateCustomerOrders?: DocumentReference[];
  /** Documents that belong to the invoice: timesheets, proofs of service (BG-24). */
  supportingDocuments?: DocumentReference[];
  /** The invoices this one corrects, credits or supplements (BG-3). */
  precedingInvoices?: DocumentReference[];
  deliveryTerms?: DeliveryTerms;
  delivery?: Delivery;
  /** The period the invoice covers (BG-14) - the Leistungszeitraum. */
  period?: Period;

  /** The invoice lines (BG-25), at least one. */
  lines: InvoiceLine[];
  /** Document-level allowances and charges (BG-20, BG-21). */
  allowancesCharges?: AllowanceCharge[];
  logisticsCharges?: LogisticsCharge[];
  /** Why a category carries no tax (BT-120, BT-121), per category: `{ AE: { text, code } }`. */
  vatExemptionReasons?: Partial<Record<VatCategory, VatExemptionReason>>;
  /** The date VAT becomes chargeable, when it is not the issue date (BT-7). */
  taxPointDate?: IsoDate;
  /** The same as a code (BT-8, UNTDID 2005). */
  taxPointDateCode?: string;

  payment?: Payment;
  /** The buyer's cost centres or booking references (BT-19). */
  buyerAccountingRefs?: AccountingReference[];
  advancePayments?: AdvancePayment[];
  thirdPartyCharges?: ThirdPartyCharge[];
  thirdPartyPayments?: ThirdPartyPayment[];
  /** Amount already paid (BT-113), subtracted from the total. */
  paidAmount?: number;
  /** Rounding to reach a clean payable amount (BT-114), ADDED to the amount due. */
  roundingAmount?: number;
  /** The totals as the file states them; the writer computes its own. */
  totals?: StatedTotals;
}

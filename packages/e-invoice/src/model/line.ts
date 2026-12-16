// One invoice line (BG-25): what is invoiced, at what price, delivered where, taxed how.

import type { LineAllowanceCharge, PriceAllowanceCharge } from "./allowance-charge.ts";
import type {
  CountryCode,
  DocumentReference,
  Identifier,
  IsoDate,
  Note,
  Party,
  Period,
  Quantity,
  UnitCode,
} from "./common.ts";
import type { LineVat, TradeTax, VatExemptionReason } from "./tax.ts";

/** A reference from a line into another document. On a line the line number is the point. */
export interface LineReference {
  id?: string;
  lineId?: string;
  issueDate?: IsoDate;
  /** The kind of document (UNTDID 1001). */
  typeCode?: string;
}

/** A booking reference of the buyer, e.g. a cost centre. */
export interface AccountingReference {
  id: string;
  /** What kind of account it is (UNTDID 4437, Extended). */
  typeCode?: string;
}

/** Terms of delivery, e.g. an Incoterm, and where they apply (Extended). */
export interface DeliveryTerms {
  /** Delivery terms code, e.g. an Incoterms code `"DAP"`. */
  code: string;
  locationCountry?: CountryCode;
  locationName?: string;
}

/** A property of an item, e.g. colour "red" or weight 3 kg (BG-32). */
export interface ItemAttribute {
  name?: string;
  value?: string;
  /** The attribute as a coded type (Extended). */
  typeCode?: string;
  typeCodeList?: string;
  /** The value as a measured quantity (Extended). */
  measure?: Quantity;
}

/** A classification of the item, e.g. a UNSPSC or eCl@ss code (BT-158). */
export interface ItemClassification {
  code: string;
  /** The classification scheme (UNTDID 7143), e.g. `"STI"`. */
  scheme: string;
  schemeVersion?: string;
  /** The class name (Extended). */
  name?: string;
}

/** One physical instance of the item: its batch and serial number (Extended). */
export interface ItemInstance {
  batchId?: string;
  serialId?: string;
}

/** A component of the item, e.g. the parts of a set (Extended). */
export interface IncludedItem {
  name: string;
  description?: string;
  productId?: string;
  globalIds?: Identifier[];
  sellerItemId?: string;
  buyerItemId?: string;
  industryItemId?: string;
  quantity?: Quantity;
}

/** The gross unit price and how the net price is reached from it (BT-148, BT-147). */
export interface GrossPrice {
  amount: number;
  baseQuantity?: Quantity;
  /** The kind of price (UNTDID 5387, Extended). */
  typeCode?: string;
  /** The discount to the net price (BT-147) and, in Extended, further price allowances and charges. */
  allowancesCharges?: PriceAllowanceCharge[];
  /** The gross price including VAT (Extended). */
  grandTotal?: number;
}

/** A further net or gross price of the line beyond the first, told apart by its type code (Extended). */
export interface AdditionalPrice {
  kind: "net" | "gross";
  amount: number;
  baseQuantity?: Quantity;
  typeCode?: string;
  tax?: TradeTax;
  allowancesCharges?: PriceAllowanceCharge[];
}

/** The line's own VAT (BG-30) and what Extended adds to it. */
export interface LineTax extends LineVat {
  /** The VAT amount of the line (Extended). */
  amount?: number;
  exemption?: VatExemptionReason;
  /** When the VAT becomes due (UNTDID 2005, Extended). */
  dueDateTypeCode?: string;
}

/** The line figures as a file states them. The writer derives its own and reports a difference. */
export interface LineTotals {
  /** Line net amount (BT-131). */
  net?: number;
  charges?: number;
  allowances?: number;
  /** The line's tax in the invoice currency. */
  tax?: number;
  /** The line's tax in the VAT accounting currency. */
  taxInTaxCurrency?: number;
  /** Net plus tax. */
  grandTotal?: number;
  /** Allowances and charges together. */
  allowanceChargeTotal?: number;
}

/** One invoice line (BG-25). */
export interface InvoiceLine {
  /** Line id (BT-126). Without one the writer numbers the lines "1", "2", ... */
  id?: string;
  /** The line this one belongs to: a sub line of a group (Extended; XRechnung sub invoice line). */
  parentId?: string;
  /** Line status (UNTDID 1229, Extended). */
  statusCode?: string;
  /** What kind of line: `"DETAIL"`, `"GROUP"` or `"INFORMATION"` (Extended). */
  statusReasonCode?: string;
  notes?: Note[];

  // The item (BG-31).
  /** Item name (BT-153). */
  name: string;
  description?: string;
  sellerItemId?: string;
  buyerItemId?: string;
  /** A registered item id with its scheme, e.g. a GTIN with scheme `"0160"` (BT-157). */
  standardItemId?: Identifier;
  /** An item id without a scheme (Extended). */
  productId?: string;
  industryItemId?: string;
  modelId?: string;
  modelName?: string;
  brandName?: string;
  batchIds?: string[];
  attributes?: ItemAttribute[];
  classifications?: ItemClassification[];
  instances?: ItemInstance[];
  originCountry?: CountryCode;
  includedItems?: IncludedItem[];
  manufacturer?: Party;

  // Price and agreement (BG-29).
  /** Net price of one unit, after price discounts (BT-146). Mandatory except on Extended group and information lines. */
  netUnitPrice?: number;
  /** The quantity the price refers to (BT-149), default 1 - a price "per 100". */
  priceBaseQuantity?: number;
  /** Unit of that quantity (BT-150). */
  priceBaseUnit?: UnitCode;
  /** The kind of net price (UNTDID 5387, Extended). */
  netPriceTypeCode?: string;
  /** Tax included in the net price, for consumer invoices (Extended). */
  netPriceTax?: TradeTax;
  grossPrice?: GrossPrice;
  /** The price after every allowance and charge (Extended). */
  effectiveNetPrice?: { amount: number; baseQuantity?: Quantity };
  additionalPrices?: AdditionalPrice[];
  /** The buyer's order and the line in it (BT-132). */
  purchaseOrder?: LineReference;
  salesOrder?: LineReference;
  quotation?: LineReference;
  contract?: LineReference;
  ultimateCustomerOrders?: LineReference[];
  additionalDocuments?: DocumentReference[];
  /** The seller of this item, when it is not the invoice's seller (Extended). */
  itemSeller?: Party;
  deliveryTerms?: DeliveryTerms;

  // Delivery.
  /** Invoiced quantity (BT-129). Mandatory except on Extended group and information lines. */
  quantity?: number;
  /** Unit of the invoiced quantity (BT-130). */
  unit?: UnitCode;
  chargeFreeQuantity?: Quantity;
  packageQuantity?: Quantity;
  /** Units per package. */
  perPackageQuantity?: Quantity;
  deliveryDate?: IsoDate;
  shipTo?: Party;
  ultimateShipTo?: Party;
  despatchAdvice?: LineReference;
  receivingAdvice?: LineReference;
  deliveryNote?: LineReference;

  // Settlement.
  /** The line's VAT (BG-30). Mandatory except on Extended group and information lines. */
  vat?: LineTax;
  /** Further taxes on the line (Extended). */
  otherTaxes?: TradeTax[];
  /** The period this line covers (BG-26). */
  period?: Period;
  allowancesCharges?: LineAllowanceCharge[];
  /** The earlier invoice lines this one corrects (Extended). */
  precedingInvoices?: LineReference[];
  /** What this line invoices when it is a thing, e.g. a meter number (BT-128). */
  objectRefs?: Identifier[];
  /** The buyer's cost centre or account for this line (BT-133). */
  buyerAccountingRefs?: AccountingReference[];
  /** The figures as the file states them; the writer computes its own. */
  totals?: LineTotals;
}

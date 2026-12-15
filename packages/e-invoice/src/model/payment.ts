// How the invoice is paid: the means (BG-16), the terms (BT-20, BT-9), the direct debit (BG-19).

import type { IsoDate, Party, Quantity } from "./common.ts";
import type { LineVat, TradeTax, VatExemptionReason } from "./tax.ts";

/** An account to pay into (BG-17). */
export interface PayeeAccount {
  /** IBAN (BT-84). */
  iban?: string;
  /** A national account number, where there is no IBAN (BT-84). */
  accountNumber?: string;
  /** Account holder (BT-85). */
  name?: string;
  /** BIC of the bank (BT-86). */
  bic?: string;
}

/** The account a direct debit is taken from (BT-91). */
export interface DebitedAccount {
  iban: string;
  /** Account holder (EN 16931 revision, Extended). */
  name?: string;
  /** BIC of the payer's bank (EN 16931 revision, Extended). */
  bic?: string;
}

/** A payment card (BG-18). Never more than the last digits of the number. */
export interface PaymentCard {
  /** Primary account number, usually only the last 4-6 digits (BT-87). */
  number: string;
  /** The card network, e.g. `VISA`. UBL requires it (`CardAccount/NetworkID`); EN 16931 and CII have no place for it. */
  network?: string;
  /** Card holder name (BT-88). */
  holder?: string;
}

/** UNTDID 4461 codes of a direct debit: the payee collects, the mandate (BT-89) belongs here. */
export const DIRECT_DEBIT_CODES: ReadonlySet<string> = new Set(["49", "59"]);

/**
 * One way to pay (BG-16). Both syntaxes hold one account per entry, so several accounts to pay into
 * (BG-17 is 0..n) are several entries with the same code.
 */
export interface PaymentMeans {
  /** UNTDID 4461, e.g. `"58"` SEPA credit transfer, `"59"` SEPA direct debit (BT-81). */
  code: string;
  /** In words (BT-82). */
  text?: string;
  /** The account to pay into (BG-17). */
  account?: PayeeAccount;
  card?: PaymentCard;
  debitedAccount?: DebitedAccount;
}

/**
 * An early-payment discount - Skonto. Not an allowance: it is conditional, so it must not reduce
 * the total. Written into the payment terms text the way XRechnung prescribes; see `skonto.ts`.
 */
export interface CashDiscount {
  /** Days from the issue date within which paying earns the discount, e.g. `14`. */
  days: number;
  /** e.g. `2` for 2 %. */
  percent: number;
  /** Defaults to the total including VAT (BT-112), which is what German practice uses. */
  baseAmount?: number;
}

/** A structured discount or penalty for paying early or late (Extended). */
export interface PaymentAdjustment {
  /** The date the period is counted from. */
  basisDate?: IsoDate;
  /** The period, e.g. 14 days. */
  period?: Quantity;
  baseAmount?: number;
  percent?: number;
  amount?: number;
}

/** Payment terms (BT-20). EN 16931 has one set; Extended allows several, e.g. instalments. */
export interface PaymentTerms {
  /** The terms in words (BT-20). */
  description?: string;
  /** Skonto tiers, written into `description` in the structured form XRechnung prescribes. */
  cashDiscounts?: CashDiscount[];
  /** Payment due date (BT-9). */
  dueDate?: IsoDate;
  /** Mandate reference of a direct debit (BT-89). */
  mandateReference?: string;
  /** The amount due under these terms, for an instalment (Extended). */
  partialAmount?: number;
  penalty?: PaymentAdjustment;
  discount?: PaymentAdjustment;
  /** Who is paid under these terms, when it is not the payee (Extended). */
  payee?: Party;
}

/** An amount paid in advance and settled by this invoice (Extended). */
export interface AdvancePayment {
  amount: number;
  date?: IsoDate;
  /** The tax contained in the advance payment, per category. */
  taxes: TradeTax[];
  /** The invoice the advance payment was made against. */
  invoice?: { id: string; issueDate?: IsoDate; typeCode?: string };
}

/** A charge collected on behalf of a third party, outside the invoice total (BG-34, Extended). */
export interface ThirdPartyCharge {
  reason: string;
  amount: number;
}

/** An amount a third party paid towards this invoice (XRechnung BG-DEX-09, UBL only). */
export interface ThirdPartyPayment {
  /** What kind of payment (BT-DEX-001). */
  type: string;
  amount: number;
  description: string;
}

/** A service fee for logistics, e.g. freight (Extended). */
export interface LogisticsCharge {
  description: string;
  amount: number;
  vat: LineVat;
  vatExemption?: VatExemptionReason;
  /** The amount including VAT. */
  grandTotal?: number;
  /** Further taxes on the charge. */
  otherTaxes?: TradeTax[];
}

/** How the invoice is to be paid. */
export interface Payment {
  /** The ways to pay (BG-16). */
  means?: PaymentMeans[];
  terms?: PaymentTerms[];
  /** Remittance information shown to the payer, e.g. the invoice number (BT-83). */
  reference?: string;
  /** The seller's creditor id for direct debits - the German Glaeubiger-ID (BT-90). */
  creditorId?: string;
}

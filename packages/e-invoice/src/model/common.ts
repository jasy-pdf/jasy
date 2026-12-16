// The building blocks every part of an invoice reuses. Each is named ONCE here; a party, an address
// or a document reference means the same wherever it appears, so it has the same fields everywhere.

/** ISO 8601 calendar date, `"YYYY-MM-DD"`. */
export type IsoDate = string;
/** ISO 4217 currency code, e.g. `"EUR"`. */
export type CurrencyCode = string;
/** ISO 3166-1 alpha-2 country code, e.g. `"DE"`. */
export type CountryCode = string;
/** UN/ECE Rec 20 unit code, e.g. `"C62"` (piece), `"HUR"` (hour), `"KGM"` (kg). */
export type UnitCode = string;

/** An identifier and, when it comes from a registry, the scheme it belongs to (ISO 6523 ICD, EAS ...). */
export interface Identifier {
  id: string;
  /** e.g. `"0088"` GLN, `"0204"` Leitweg-ID, `"EM"` email. Without a scheme the id is the party's own. */
  scheme?: string;
}

/** A quantity in a unit. */
export interface Quantity {
  value: number;
  unit?: UnitCode;
}

/** A postal address. Only the country is mandatory. */
export interface PostalAddress {
  line1?: string;
  line2?: string;
  line3?: string;
  postCode?: string;
  city?: string;
  /** Region, county or state. */
  subdivision?: string;
  country: CountryCode;
}

/** A contact point at a party. */
export interface Contact {
  /** The person's name or a function, e.g. "Accounts payable". */
  name?: string;
  department?: string;
  phone?: string;
  fax?: string;
  email?: string;
  /** What kind of contact this is (UNTDID 3139, Extended). */
  typeCode?: string;
}

/**
 * A party to the invoice: the seller, the buyer, and every other role (payee, tax representative,
 * ship-to, invoicer ...). All roles share these fields; which a role may carry depends on the profile.
 */
export interface Party {
  name?: string;
  /** Identifiers of the party. Without a scheme it is an id assigned by the seller or buyer. */
  identifiers?: Identifier[];
  /** The party's role (UNTDID 3035, Extended). */
  roleCode?: string;
  /** Free text about the party. For the seller this is the additional legal information (BT-33). */
  description?: string;
  /** Trading name, when it differs from the legal name. */
  tradingName?: string;
  /** Registration of the legal entity, e.g. the Handelsregisternummer. */
  legalRegistration?: Identifier;
  /** The address the legal entity is registered at (Extended). */
  legalAddress?: PostalAddress;
  address?: PostalAddress;
  contacts?: Contact[];
  /** Where the party receives electronic invoices: an email, a Peppol id, a Leitweg-ID ... */
  electronicAddress?: Identifier;
  /** VAT identifier, e.g. `"DE123456789"`. */
  vatId?: string;
  /** Tax number (Steuernummer), alternative or additional to the VAT identifier. */
  taxNumber?: string;
}

/** A file carried inside the invoice XML (base64). */
export interface AttachedFile {
  content: Uint8Array;
  /** e.g. `"application/pdf"`, `"text/csv"`. */
  mimeType: string;
  filename: string;
}

/** A reference to another document: an order, a contract, a delivery note, an earlier invoice ... */
export interface DocumentReference {
  id: string;
  /** The line within that document. */
  lineId?: string;
  issueDate?: IsoDate;
  /** The kind of document (UNTDID 1001). */
  typeCode?: string;
  /** The kind of reference, or the scheme of an object identifier (UNTDID 1153). */
  referenceTypeCode?: string;
  /** A description of the document. */
  name?: string;
  /** Where to fetch it. */
  url?: string;
  file?: AttachedFile;
}

/** A span of days, both ends inclusive. */
export interface Period {
  start?: IsoDate;
  end?: IsoDate;
  /** Free text, e.g. "billing month March" (Extended, document level only). */
  description?: string;
}

/** A free-text note, optionally qualified by what it is about. */
export interface Note {
  text: string;
  /** What the note is about (UNTDID 4451), e.g. `"AAI"` general information, `"REG"` regulatory. */
  subjectCode?: string;
  /** A coded content (Extended). */
  contentCode?: string;
}

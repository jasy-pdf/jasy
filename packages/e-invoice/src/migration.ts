// The fields 1.0.0-rc.1 took that changed in rc.2, and where each lives now - the ONE list. The guard
// below, the migration table in the README and the landing page are all held to it by tests.
//
// rc.2 is the model's last reshape: since then a field is only ever ADDED (tests/model/api.test.ts).

export interface MovedField {
  /** The rc.1 path, `[]` for "every entry". */
  was: string;
  /** Only when the path still exists and its TYPE changed: the rc.1 type, e.g. `"string"`. */
  wasType?: "string";
  /** Where the value goes now. `[0]` means: the first (usually only) entry of the new list. */
  now: string;
  /** What else to know, in a few words. */
  note?: string;
}

export const MOVED_IN_RC2: readonly MovedField[] = [
  // the invoice
  { was: "dueDate", now: "payment.terms[0].dueDate" },
  { was: "purchaseOrderRef", now: "purchaseOrder.id" },
  { was: "salesOrderRef", now: "salesOrder.id" },
  { was: "contractRef", now: "contract.id" },
  { was: "projectRef", now: "project.id" },
  { was: "tenderRef", now: "tenders[0].id" },
  { was: "objectRef", now: "invoicedObjects[0].id" },
  { was: "buyerAccountingRef", now: "buyerAccountingRefs[0].id" },
  { was: "notes[]", wasType: "string", now: "notes[].text", note: "each note is { text }" },
  { was: "noteSubjectCode", now: "notes[].subjectCode", note: "per note" },
  { was: "precedingInvoices[].number", now: "precedingInvoices[].id" },
  { was: "supportingDocuments[].reference", now: "supportingDocuments[].id" },
  { was: "supportingDocuments[].description", now: "supportingDocuments[].name" },
  { was: "payeeName", now: "payee.name" },
  { was: "payeeIdentifier", now: "payee.identifiers[0].id" },
  { was: "payeeLegalRegistrationId", now: "payee.legalRegistration.id" },
  // seller and buyer
  { was: "seller.identifier", now: "seller.identifiers[0].id" },
  { was: "seller.legalRegistrationId", now: "seller.legalRegistration.id" },
  { was: "seller.additionalLegalInfo", now: "seller.description" },
  {
    was: "seller.electronicAddress",
    wasType: "string",
    now: "seller.electronicAddress.id",
    note: 'with scheme: "EM" for an email, as rc.1 wrote it',
  },
  { was: "seller.contact", now: "seller.contacts[0]" },
  { was: "buyer.identifier", now: "buyer.identifiers[0].id" },
  { was: "buyer.legalRegistrationId", now: "buyer.legalRegistration.id" },
  {
    was: "buyer.electronicAddress",
    wasType: "string",
    now: "buyer.electronicAddress.id",
    note: 'with scheme: "EM" for an email, as rc.1 wrote it',
  },
  { was: "buyer.contact", now: "buyer.contacts[0]" },
  // delivery
  { was: "delivery.recipientName", now: "delivery.shipTo.name" },
  { was: "delivery.locationId", now: "delivery.shipTo.identifiers[0].id" },
  { was: "delivery.address", now: "delivery.shipTo.address" },
  // lines
  {
    was: "lines[].standardItemId",
    wasType: "string",
    now: "lines[].standardItemId.id",
    note: 'with scheme: "0160" for a GTIN, as rc.1 wrote it',
  },
  { was: "lines[].note", now: "lines[].notes[0].text" },
  { was: "lines[].objectRef", now: "lines[].objectRefs[0].id" },
  { was: "lines[].orderLineRef", now: "lines[].purchaseOrder.lineId" },
  { was: "lines[].buyerAccountingRef", now: "lines[].buyerAccountingRefs[0].id" },
  {
    was: "lines[].allowancesCharges[].vat",
    now: "(remove it)",
    note: "a line allowance has no VAT of its own, the line's applies",
  },
  // payment
  { was: "payment.meansCode", now: "payment.means[0].code" },
  { was: "payment.meansText", now: "payment.means[0].text" },
  { was: "payment.iban", now: "payment.means[0].account.iban" },
  { was: "payment.accountName", now: "payment.means[0].account.name" },
  { was: "payment.bic", now: "payment.means[0].account.bic" },
  { was: "payment.terms", wasType: "string", now: "payment.terms[0].description" },
  { was: "payment.cashDiscounts", now: "payment.terms[0].cashDiscounts" },
  { was: "payment.directDebit.mandateReference", now: "payment.terms[0].mandateReference" },
  { was: "payment.directDebit.creditorId", now: "payment.creditorId" },
  { was: "payment.directDebit.debitedIban", now: "payment.means[0].debitedAccount.iban" },
];

/** An invoice written for rc.1. The message lists every field to move, so one run shows them all. */
export class Rc1InvoiceError extends Error {
  readonly fields: readonly MovedField[];

  constructor(fields: readonly MovedField[]) {
    super(
      `This invoice uses fields that moved in @jasy/e-invoice 1.0.0-rc.2:\n` +
        fields.map((f) => `  ${f.was}  ->  ${f.now}${f.note ? `  (${f.note})` : ""}`).join("\n") +
        `\nThe whole table: https://jasy.dev/docs/invoicing/migrate-rc2`,
    );
    this.name = "Rc1InvoiceError";
    this.fields = fields;
  }
}

/** The rc.1 fields an invoice still uses, in the order of the table. */
export function rc1Fields(invoice: object): MovedField[] {
  return MOVED_IN_RC2.filter((field) =>
    valuesAt(invoice, field.was).some((value) =>
      field.wasType ? typeof value === field.wasType : value !== undefined,
    ),
  );
}

/** Throws `Rc1InvoiceError` when the invoice still uses rc.1 fields. */
export function refuseRc1Fields(invoice: object): void {
  const fields = rc1Fields(invoice);
  if (fields.length) throw new Rc1InvoiceError(fields);
}

/** Every value at a path, `[]` fanning out over a list. */
function valuesAt(root: unknown, path: string): unknown[] {
  let values = [root];
  for (const step of path.split(".")) {
    const list = step.endsWith("[]");
    const name = list ? step.slice(0, -2) : step;
    values = values.flatMap((value) => {
      if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, name))
        return [];
      const next = (value as Record<string, unknown>)[name];
      return list ? (Array.isArray(next) ? next : []) : [next];
    });
  }
  return values;
}

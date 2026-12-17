<p align="center">
  <img src="https://raw.githubusercontent.com/jasy-pdf/jasy/main/docs/logo.png" width="120" alt="jasy">
</p>

<h1 align="center">@jasy/e-invoice</h1>

<p align="center">
  <b>ZUGFeRD &amp; XRechnung e-invoices in pure TypeScript.</b><br>
  One object in - a conformant PDF/A-3 and the EN-16931 XML out. No Java, no headless browser, no upload.
</p>

<p align="center"><code>npm i @jasy/e-invoice</code> &nbsp;·&nbsp; MIT</p>

> [!WARNING]
> **Coming from 1.0.0-rc.1? rc.2 renames 40 invoice fields.** Your invoice will not render until you
> move them - every one is named in the error, and [the table below](#upgrading-from-rc1) shows where
> each goes. A minimal invoice (seller, buyer, lines) is not affected.

---

## One call. A complete, conformant invoice.

You bring the line items. `@jasy/e-invoice` **derives the totals and the VAT breakdown**, lays out a
human-readable PDF/A-3, and embeds the EN-16931 XML right inside it.

```ts
import { renderZugferd } from "@jasy/e-invoice";

const { bytes, xml } = await renderZugferd(
  {
    number: "INV-2026-0042",
    issueDate: "2026-06-21",
    currency: "EUR",
    seller: {
      name: "Northwind Studio GmbH",
      vatId: "DE123456789",
      address: { city: "Berlin", postCode: "10115", country: "DE" },
    },
    buyer: {
      name: "Globex Corporation Ltd",
      address: { city: "Munich", postCode: "80331", country: "DE" },
    },
    lines: [
      {
        name: "Website design & build",
        quantity: 1,
        unit: "C62",
        netUnitPrice: 9600,
        vat: { category: "S", ratePercent: 19 },
      },
      {
        name: "Printed brand book",
        quantity: 25,
        unit: "C62",
        netUnitPrice: 28,
        vat: { category: "S", ratePercent: 7 },
      },
    ],
    payment: {
      means: [{ code: "58", account: { iban: "DE02120300000000202051" } }], // SEPA transfer
      terms: [{ dueDate: "2026-07-05", description: "Payable within 14 days." }],
    },
  },
  { locale: "en" }, // de / en / fr - or override individual labels
);
// bytes -> a valid ZUGFeRD PDF/A-3   ·   xml -> the embedded EN-16931 XML
```

<p align="center">
  <img src="https://raw.githubusercontent.com/jasy-pdf/jasy/main/docs/invoice.png" width="460" alt="a generated ZUGFeRD invoice">
</p>

## You never do the invoice math again

Hand it the line items - it computes the line nets, the document totals and the EN-16931 VAT breakdown,
with spec-correct rounding. The amounts are correct **by construction**, so the single biggest class of
EN-16931 failures (the BR-CO total checks) simply cannot happen. Discounts, surcharges and reverse-charge
(category AE, with the exemption reason) are handled for you.

## The fields a real invoice actually needs

```ts
payment: {
  means: [{ code: "59", debitedAccount: { iban: "DE02120300000000202051" } }], // SEPA collection
  creditorId: "DE98ZZZ09999999999",
  terms: [{
    dueDate: "2026-09-30",
    cashDiscounts: [{ days: 14, percent: 2 }],         // Skonto, written into BT-20 (see below)
    mandateReference: "MND-2024-00871",
  }],
},
allowancesCharges: [
  { isCharge: false, baseAmount: 3980, percent: 10, reason: "Framework agreement",
    vat: { category: "S", ratePercent: 19 } },         // "10%", not a pre-computed sum
],
precedingInvoices: [{ id: "INV-0187", issueDate: "2026-08-14" }], // what a credit note corrects
supportingDocuments: [{ id: "TS-09", file: { content, mimeType, filename } }], // a timesheet
roundingAmount: -0.4,                                   // collect a round figure
taxCurrency: "EUR", taxTotalInTaxCurrency: 172.4,       // invoicing in a foreign currency
```

Every list in the model is a list because the standard allows more than one: several accounts to pay
into, several sets of payment terms, a note per subject. The common case is one entry.

**Skonto is not a discount**, and that distinction is the reason it has its own field. A reduction
that only applies on early payment must not reduce the invoice total - entered as an allowance it
would be deducted immediately, giving a file that passes every validator and states the wrong sum.
It goes into the payment terms in the form XRechnung reads back, and the pre-flight names the mistake
if you reach for an allowance instead.

An attachment travels **twice**: base64 in the XML for a machine, and as an embedded file in the
PDF/A-3 for a person.

## ZUGFeRD and XRechnung. CII and UBL. And Extended.

```ts
import { renderZugferd, toCII, toUBL, computeInvoice } from "@jasy/e-invoice";

await renderZugferd(invoice, { profile: "xrechnung" }); // the German B2G profile (Leitweg-ID, BR-DE)
await renderZugferd(invoice, { profile: "extended" }); // Factur-X Extended: group lines, every Extended field
toCII(invoice, computeInvoice(invoice)); // the raw UN/CEFACT CII XML
toUBL(invoice, computeInvoice(invoice)); // the raw OASIS UBL XML
```

EN 16931 and the German **XRechnung** profile, in **both** permitted syntaxes - out of the box. And
**Factur-X Extended** in CII (UBL has no Extended): every field of the model, logistics charges, and
lines grouped under a line:

```ts
const vat = { category: "S", ratePercent: 19 } as const;
const lines = [
  { id: "1", name: "Office starter kit" }, // a group: the sum of its lines, never billed itself
  { id: "1.1", parentId: "1", name: "Desk lamp", quantity: 2, unit: "H87", netUnitPrice: 25, vat },
  { id: "1.2", parentId: "1", name: "Notebook", quantity: 10, unit: "H87", netUnitPrice: 3, vat },
];
await renderZugferd({ ...invoice, lines }, { profile: "extended" }); // billed: 80.00 net
```

Only the detail lines are billed; the group states their sum and is printed above them, its lines
indented. Which line is a group and which a detail is derived - set `statusReasonCode` only for an
`"INFORMATION"` line, one that is shown and never billed.

## Read any e-invoice

```ts
import { readInvoice } from "@jasy/e-invoice";

const { invoice, due, profile, syntax, warnings } = await readInvoice(bytes); // a PDF or the XML

// What to pay, by when, where to - absent only if the file states no amount and its lines give none.
if (due)
  console.log(due.amount, due.currency, due.dueDate, due.accounts[0]?.iban, due.cashDiscounts);
```

ZUGFeRD, Factur-X and XRechnung, CII and UBL, every profile from Minimum to Extended - into the same
`Invoice` model you write with, so what you read you can write again or convert to the other syntax.
A received invoice is taken as it states its figures; whether they add up is `jasy validate`'s
question. What no standard defines lands in `extras`, never silently dropped.

## Validate it - locally, against the real rules

The XML this emits passes the **official KoSIT EN-16931 + XRechnung Schematron**; the PDF passes
**veraPDF**, the official ISO 19005 (PDF/A) validator. Don't take our word for it - check any invoice,
yours or ours, with [`@jasy/cli`](https://npmx.dev/@jasy/cli):

```bash
npx @jasy/cli validate ./invoice.pdf
```

## Upgrading from rc.1

**Does it affect you?** Only if your invoice sets one of the fields below. A minimal invoice - number,
dates, currency, seller, buyer, lines - is unchanged. If you are affected, rendering stops with an
`Rc1InvoiceError` that lists every field to move, so one run tells you all of them.

**Why:** rc.2 reads any e-invoice into the same model you write with. A received invoice can carry
two bank accounts, three sets of payment terms, one note per subject, identifiers with a scheme - the
rc.1 shape had room for one of each. The model now has every place the standard has, so it never
needs reshaping again: from here on fields are only ever added.

**Before (rc.1):**

```ts
seller: {
  name: "Northwind GmbH",
  address: { city: "Berlin", country: "DE" },
  electronicAddress: "billing@northwind.de",
  contact: { name: "A. Schmidt", email: "billing@northwind.de" },
},
dueDate: "2026-10-09",
notes: ["Thank you for your order."],
payment: {
  meansCode: "58",
  iban: "DE89370400440532013000",
  terms: "Payable within 30 days.",
},
```

**After (rc.2):**

```ts
seller: {
  name: "Northwind GmbH",
  address: { city: "Berlin", country: "DE" },
  electronicAddress: { id: "billing@northwind.de", scheme: "EM" },
  contacts: [{ name: "A. Schmidt", email: "billing@northwind.de" }],
},
notes: [{ text: "Thank you for your order." }],
payment: {
  means: [{ code: "58", account: { iban: "DE89370400440532013000" } }],
  terms: [{ dueDate: "2026-10-09", description: "Payable within 30 days." }],
},
```

Moved this way, an invoice writes **the same XML rc.1 wrote** - that is tested byte for byte.

**Every field that moved.** `[0]` is the first entry of the new list - for a single value, the only one.

<!-- migration-table: generated from src/migration.ts, held to it by tests/migration-docs.test.ts -->

| rc.1                                   | rc.2                                   | Note                                                       |
| -------------------------------------- | -------------------------------------- | ---------------------------------------------------------- |
| `dueDate`                              | `payment.terms[0].dueDate`             |                                                            |
| `purchaseOrderRef`                     | `purchaseOrder.id`                     |                                                            |
| `salesOrderRef`                        | `salesOrder.id`                        |                                                            |
| `contractRef`                          | `contract.id`                          |                                                            |
| `projectRef`                           | `project.id`                           |                                                            |
| `tenderRef`                            | `tenders[0].id`                        |                                                            |
| `objectRef`                            | `invoicedObjects[0].id`                |                                                            |
| `buyerAccountingRef`                   | `buyerAccountingRefs[0].id`            |                                                            |
| `notes[]` (a string)                   | `notes[].text`                         | each note is { text }                                      |
| `noteSubjectCode`                      | `notes[].subjectCode`                  | per note                                                   |
| `precedingInvoices[].number`           | `precedingInvoices[].id`               |                                                            |
| `supportingDocuments[].reference`      | `supportingDocuments[].id`             |                                                            |
| `supportingDocuments[].description`    | `supportingDocuments[].name`           |                                                            |
| `payeeName`                            | `payee.name`                           |                                                            |
| `payeeIdentifier`                      | `payee.identifiers[0].id`              |                                                            |
| `payeeLegalRegistrationId`             | `payee.legalRegistration.id`           |                                                            |
| `seller.identifier`                    | `seller.identifiers[0].id`             |                                                            |
| `seller.legalRegistrationId`           | `seller.legalRegistration.id`          |                                                            |
| `seller.additionalLegalInfo`           | `seller.description`                   |                                                            |
| `seller.electronicAddress` (a string)  | `seller.electronicAddress.id`          | with scheme: "EM" for an email, as rc.1 wrote it           |
| `seller.contact`                       | `seller.contacts[0]`                   |                                                            |
| `buyer.identifier`                     | `buyer.identifiers[0].id`              |                                                            |
| `buyer.legalRegistrationId`            | `buyer.legalRegistration.id`           |                                                            |
| `buyer.electronicAddress` (a string)   | `buyer.electronicAddress.id`           | with scheme: "EM" for an email, as rc.1 wrote it           |
| `buyer.contact`                        | `buyer.contacts[0]`                    |                                                            |
| `delivery.recipientName`               | `delivery.shipTo.name`                 |                                                            |
| `delivery.locationId`                  | `delivery.shipTo.identifiers[0].id`    |                                                            |
| `delivery.address`                     | `delivery.shipTo.address`              |                                                            |
| `lines[].standardItemId` (a string)    | `lines[].standardItemId.id`            | with scheme: "0160" for a GTIN, as rc.1 wrote it           |
| `lines[].note`                         | `lines[].notes[0].text`                |                                                            |
| `lines[].objectRef`                    | `lines[].objectRefs[0].id`             |                                                            |
| `lines[].orderLineRef`                 | `lines[].purchaseOrder.lineId`         |                                                            |
| `lines[].buyerAccountingRef`           | `lines[].buyerAccountingRefs[0].id`    |                                                            |
| `lines[].allowancesCharges[].vat`      | (remove it)                            | a line allowance has no VAT of its own, the line's applies |
| `payment.meansCode`                    | `payment.means[0].code`                |                                                            |
| `payment.meansText`                    | `payment.means[0].text`                |                                                            |
| `payment.iban`                         | `payment.means[0].account.iban`        |                                                            |
| `payment.accountName`                  | `payment.means[0].account.name`        |                                                            |
| `payment.bic`                          | `payment.means[0].account.bic`         |                                                            |
| `payment.terms` (a string)             | `payment.terms[0].description`         |                                                            |
| `payment.cashDiscounts`                | `payment.terms[0].cashDiscounts`       |                                                            |
| `payment.directDebit.mandateReference` | `payment.terms[0].mandateReference`    |                                                            |
| `payment.directDebit.creditorId`       | `payment.creditorId`                   |                                                            |
| `payment.directDebit.debitedIban`      | `payment.means[0].debitedAccount.iban` |                                                            |

<!-- /migration-table -->

### For AI coding assistants

Migrating code from `@jasy/e-invoice` 1.0.0-rc.1 to rc.2: rewrite every object passed to
`renderZugferd`, `toCII`, `toUBL`, `computeInvoice` or the pre-flight checks.

- Apply the table above exactly; it is complete. Leave every field not in it as it is.
- `[0]` means a one-entry list: `payment.iban: "X"` becomes `payment: { means: [{ account: { iban: "X" } }] }`.
- Fields that land in the same list entry share it: `meansCode`, `meansText`, `iban`, `accountName`,
  `bic` and `directDebit.debitedIban` all go into `payment.means[0]`; `dueDate`, `terms`,
  `cashDiscounts` and `directDebit.mandateReference` all go into `payment.terms[0]`.
- `notes: ["a", "b"]` with `noteSubjectCode: "X"` becomes `notes: [{ text: "a", subjectCode: "X" }, { text: "b", subjectCode: "X" }]`.
- A string `electronicAddress` becomes `{ id, scheme: "EM" }` and a string `standardItemId` becomes
  `{ id, scheme: "0160" }` - the schemes rc.1 wrote, so the XML stays the same.
- Remove `vat` from line-level allowances and charges.
- Done when `computeInvoice(invoice)` no longer throws `Rc1InvoiceError`.

## Under the hood

- **Hand-built PDF/A-3** that passes veraPDF - matched, not approximated. No Java.
- **Font subsetting + compression** - only the glyphs you use are embedded; streams are FlateDecode'd.
- **Byte-exact round-trips** - `write → readInvoice → write` reproduces the identical XML, in both
  syntaxes, checked against the same maximal fixture the writer is measured by, and every invoice of
  the official KoSIT test suite is read, written back and converted without losing a figure.
- Built on [`@jasy/pdf`](https://npmx.dev/@jasy/pdf), a hand-rolled, Flutter-style PDF engine.

## Why this exists

Java has **Mustang**. PHP has **horstoeko**. Python has **factur-x**. Node had nothing polished and
dependency-light. Now it has jasy.

## Honest scope

Every business term of EN 16931 and of Factur-X Extended has its place in the model, each field
carrying its `BT-` / `BG-` code in its doc comment. jasy **writes** EN 16931 and XRechnung, in CII and
UBL, and Factur-X Extended in CII; it **reads** every profile. A field one syntax has no element for is
refused by name when you write that syntax, never dropped - and so is a Factur-X Extended field in EN
16931, or a list longer than the profile allows (`NotInProfileError`), read off the schema itself. A term EN 16931 requires and an
invoice lacks (its register cardinality) is named by the pre-flight before the file exists and reported by
the reader as `missing-term`. The conditional rules (reverse charge needs both VAT ids, ...) are the
pre-flight's and the official validators' - `jasy validate` runs all of them on a file you received.

Quantities, prices and rates keep up to ten decimals - more than any bank keeps.

Pre-1.0: the `Invoice` fields are frozen by a test; from rc.2 on they are only ever added.

---

<p align="center">MIT &nbsp;·&nbsp; part of <a href="https://github.com/jasy-pdf/jasy">jasy</a></p>

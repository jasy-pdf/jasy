# @jasy/e-invoice — CLAUDE.md

ZUGFeRD / Factur-X / XRechnung on top of `@jasy/pdf`: one `Invoice` object in, a PDF/A-3 with the
EN 16931 XML embedded out, in both permitted syntaxes (CII and UBL). This is the strategic prize of
the whole project and it is **legally critical** - a wrong invoice costs a customer money, not a
pixel. Read this before touching anything here.

## The shape

ONE `Invoice` model for writing and reading (`src/model/`, re-exported by `src/invoice.ts`): every
Factur-X Extended term at its place, each field with its `BT-` / `BG-` code. `compute.ts` derives every
total and the VAT breakdown - the user never types a sum, so the BR-CO total rules cannot fail for an
invoice we author. A received one keeps the figures it states (see the trap below).

- **Write** (`src/write/`): `complete()` puts every derived value into the model (line ids, totals, VAT
  groups, BT-83); `cii.ts` / `ubl.ts` then write it from the bindings (`model/binding.ts`,
  `model/ubl-binding.ts`) in the order generated from the vendored XSDs (`model/cii-order.ts`,
  `model/ubl-order.ts`, by `scripts/gen-*-order.mjs`). A field without a place in a syntax THROWS by name;
  a new field needs a binding row, not writer code. Skonto stays tiers in the model; the writers fold
  them into the BT-20 text (`foldSkonto`) and the reader unfolds them again. Profiles: EN 16931 and
  XRechnung in CII and UBL, Factur-X Extended in CII only (`toUBL` refuses it); `complete()` measures
  what the invoice holds against the profile it writes.
- **Read** (`src/read/`): `readInvoice(pdf | xml)` - the same bindings backwards; `warnings` with stable
  codes, `extras` for what no standard defines. What it reads, written again, is `complete(invoice)`.
  `due` (`due.ts`, `paymentDue`) gathers what the payer needs - amount, date, accounts, reference,
  direct debit, Skonto - from the five groups the standard spreads it over.

`template.ts` draws the paper. `profile-check.ts` is the
pre-flight (`en16931Problems`, `xrechnungProblems`): plain sentences before the file exists.
`register-check.ts` is what the standard itself says, never written as rules by hand: the EN 16931 XSD
(`model/en-schema.ts`, generated) decides which elements exist and how often - a Factur-X Extended field
or a list past its maximum is refused by `complete()` (`NotInProfileError`); the register's cardinality
decides what is required - said by the pre-flight, and by the reader as `missing-term`. `render.ts`
assembles the PDF/A-3. `skonto.ts`, `allowance.ts`, `attachment.ts` each own ONE derived thing.

**Provide inputs, we compute the maths.** Anything derivable is derived, in exactly one place, and
every consumer (totals, CII, UBL, paper, the CLI reader) reads that place. `acAmount` resolves an
allowance whether it was stated as a sum or as `baseAmount` + `percent`; `resolveDiscounts` turns a
Skonto tier into its deadline and amounts. Four separate `base * percent / 100` expressions is how
the printed figure and the billed figure start disagreeing.

## The question "do we cover everything?" has exactly one answer

**`COVERAGE.md`** in this directory (gitignored - ours, not shipped). Every business term of the
standard, read out of the source, with the counts DERIVED from the rows. It exists because that
question was answered "yes" five times from memory while `invoice.ts`'s own header listed the
deferred groups. Never answer it from memory again; update the register and read the number.

The term LIST itself was compiled from knowledge and then cross-checked against the Peppol BIS 3.0
syntax binding (2026-09-11): two address-line-3 terms were missing and are in now; the register and
Peppol name the same business terms. The crawl is one command away if the list ever changes.

Every EN 16931 term is modelled, written, read and printed; `fixture-is-maximal` derives the list
from the register (`terms.ts`), not from memory.

## The schemas are the authority, not memory

`schema/cii` (Factur-X 1.10.0 = ZUGFeRD 2.6.0, EN 16931), `schema/cii-extended` (the Extended XSD the
order is generated from) and `schema/ubl` (UBL 2.1) are vendored. **CII is sequence-bound**: a
correct element in the wrong slot is an invalid file, and the business-rule validator does not check
sequence. `tests/cii-order.test.ts` and `tests/ubl-order.test.ts` DERIVE the expected order from the
XSDs, never from a hand-typed list; they caught `AccountingCost` before `BuyerReference` and
`OriginatorDocumentReference` before `ContractDocumentReference`, both of which every other check
waved through. Before placing a new element, read its parent's `complexType` in the XSD:

```bash
awk '/complexType name="HeaderTradeSettlementType"/,/<\/xs:complexType>/' schema/cii/*Reusable*.xsd | grep -o 'name="[A-Za-z]*"'
```

Things the XSD settled that would otherwise have been guesses: BT-26 is `qdt:` not `udt:` (the only
qualified type we emit); `TaxTotalAmount` has `maxOccurs="2"`, which IS how BT-110 and BT-111 are
told apart (same tag, different `currencyID`); `RoundingAmount` sits before `GrandTotalAmount` yet
moves the PAYABLE, not the total - follow the semantics, not the sequence.

**The two syntaxes disagree constantly.** BT-13/BT-14 are two CII elements but one UBL
`OrderReference`; BT-17/BT-18/BG-24 share one CII element told apart by `TypeCode` (50 / 130 / 916)
but are three different UBL elements; BT-21 has a CII element and NO UBL element (the binding
prefixes the note with `#CODE#`); BG-19 is scattered over three CII blocks and kept in two UBL ones;
BT-90 hangs on the UBL SELLER party with `schemeID="SEPA"`, in the same element as BT-29.

## Traps

**Skonto is not an allowance.** A discount conditional on early payment must not reduce the total,
because at issue nobody knows whether it will be taken. It lives in BT-20 as `#SKONTO#TAGE=n#PROZENT=n.nn#`
beneath the human terms. Entered as an allowance - the obvious workaround - it deducts immediately:
schema-valid, factually false, invisible to every validator. `profile-check` names that mistake by
matching the allowance's reason text. The rationale lives in `skonto.ts` ONCE; do not copy it.

**A non-EUR invoice used to go out with no Euro tax figure and no warning.** Same shape as Skonto:
input accepted, deficient document, silence. `xrechnungProblems` now demands BT-6/BT-111 when the
currency is not EUR. The amount is NEVER derived - which exchange rate applies is a tax question.

**Attachment names collide silently.** A supporting document named `factur-x.xml` lands in the same
name tree as the invoice XML; a reader picks whichever it finds first, and veraPDF calls the file
compliant (measured). Reserved names and duplicates are REFUSED, never renamed - the name is written
twice (PDF key and XML `filename`), so renaming one half would make the halves disagree. A supporting
file is attached as `Supplement`, never `Data` - only the invoice XML is the invoice, and calling both
the same tells a reader the timesheet is.

**Paper and XML must say the same thing, and no validator checks it.** That is the defect that got
four real invoices rejected. `tests/completeness.test.ts` sets EVERY optional field to a `MARK-…`
marker and insists each reaches the page; anything deliberately left off the paper is listed there
with a reason. A value in the XML the paper does not show is a bug, not a decision.

**Money never touches a float.** `4.515` is stored as `4.51499...`, so float rounding lands a cent
short exactly where EN 16931 rounds half away from zero (42.50 at 19 % gave 8.07 VAT). `money.ts` is
the ONE boundary: every input number becomes a `@jasy/decy` Decimal there, from its shortest text, and
`ComputedInvoice` is Decimal throughout. Rounding happens per line net (BT-131), per VAT group tax
(BT-117) and for stated amounts - nowhere else. A unit price (BT-146) is kept AS STATED, at least two
decimals (the standard sets no limit; KoSIT writes `0.01146`, and cutting `1.505` to `1.50` made the XML
contradict its own line total); a derived line net is computed from exactly the price written. A quantity, a price or a rate keeps
`PRECISION` = 10 decimals (`precise`, rounded once from the number's decimal text): decy computes with
at most 30 and a product adds its factors' decimals, so a price of 16 decimals times a quantity of 15
crashed. Output is `toDecimalString`, never `toFixed`
(`(1.005).toFixed(2)` is `"1.00"`); the paper formats the same decimal TEXT through `Intl`.

**A group line is not billed.** In Factur-X Extended a line may belong to another (`parentId`); the line
above states the SUM of its lines (GROUP), an INFORMATION line is shown and never billed. Only DETAIL
lines (and lines without a kind) count in BT-106 and the VAT breakdown - counted the EN 16931 way, the
group is billed twice, and EN 16931's rules call a valid Extended file invalid for exactly that. A
billed line may list its parts below it as INFORMATION (a set sold as one, FeRD X06); a billed line
below a billed line is refused by `complete()`.
`line-kind.ts` is the one place that knows the kinds; totals, writer, pre-flight and paper ask it. A
logistics service charge (BG-X-42) is a document charge: in BT-108 and its VAT group.

**Percent and amount can contradict.** An allowance may state both; the amount WINS (it is what the
totals use) and `profile-check` reports the disagreement with both figures. Overruling the user
silently would hide a typo.

**A received invoice is what it STATES.** Its totals and line nets are shown as written, never
recomputed: a Minimum invoice has no lines, an Extended one may have group lines without quantity, and
valid KoSIT samples state nets a cent off price x quantity. Whether the figures agree is BR-CO's
question, checked against the stated line nets.

## The tests that guard, and what each one is for

- **`fixture-is-maximal`** - `tests/support/maximal.ts` sets every EN 16931 term, and this test proves
  it against the register: every term's model path is SET in `complete(maximal)` and comes back from
  both syntaxes (UBL minus its named gaps). Every symmetry test runs against THAT fixture and no other: a fixture
  shaped by the consumer cannot find what the consumer lacks (the CLI round-trip ran for weeks on
  one shaped by the parser and could never notice a missing field).
- **`completeness`** - every field that reaches the XML reaches the paper.
- **`cii-order` / `ubl-order`** - sequence derived from the vendored XSDs.
- **`determinism`** - the same invoice twice is byte-identical, with a counter-test that a changed
  number DOES change the bytes so it cannot pass vacuously. Byte-stable per library VERSION.
- **`exact-money`** - `tests/support/hard-numbers.ts` lands every derived figure on a half cent; the
  expected figures were worked out with integers, never with the code under test. Plus a sweep of
  every net amount 0.01-200.00 at 7 % and 19 %.
- **`tests/register-check.test.ts`** - an Extended field and a list past EN's maximum are refused, a
  required term (the scheme of an electronic address) is named, a file lacking BT-115 is reported; the
  maximal invoice, the hard numbers and a moved rc.1 invoice pass untouched. Every KoSIT and FeRD
  sample, read, raises nothing its own profile allows (checked by `scripts/read-corpus.mjs`).
- **`tests/model/api.test.ts`** - the `Invoice` fields users write against, frozen in
  `api/invoice-fields.txt`: one that disappears or changes type fails. A new field is added by
  `node scripts/gen-api.mjs`, and the file's diff must show only added lines. `api/rc1-fields.txt` is
  what rc.1 took: each is unchanged or in the migration table.
- **`tests/migration.test.ts`** - an rc.1 invoice (`tests/support/rc1-invoice.ts`, frozen) is refused
  with every moved field named (`Rc1InvoiceError`), and moved as `src/migration.ts` says it writes what
  rc.1 wrote (`tests/fixtures/rc1/`, produced by the rc.1 source).
- **`tests/read/round-trip.test.ts`** - `readInvoice(write(x))` deep-equals `complete(x)`, both
  syntaxes, plus the same bytes once more. Values, not only bytes: a reader that leaves `#AAI#text` raw
  writes the same bytes again and would pass a byte check.

## How to verify - the three gates, and only one is ours

1. **Pre-flight**: `en16931Problems(invoice)` / `xrechnungProblems(invoice)` - a courtesy, never the
   authority. It knows only the rules we wrote into it.
2. **Arithmetic by construction** - `computeInvoice`. The one gate we can guarantee.
3. **The official validators**, foreign software with the last word:
   - PDF/A-3b: `~/.jasy/verapdf/verapdf -f 3b <file>.pdf` → look for `isCompliant="true"`.
   - Schema: `xmllint --noout --schema schema/cii/Factur-X_1.10.0_EN16931.xsd <cii>.xml` and
     `xmllint --noout --schema schema/ubl/maindoc/UBL-Invoice-2.1.xsd <ubl>.xml`.
   - Attachments really embedded: `pdfdetach -list <file>.pdf`, and `pdfdetach -save N` to prove the
     bytes survive.
   - **Business rules locally: `node packages/cli/dist/index.js validate <file>`** runs the official
     EN 16931 schematron plus the KoSIT XRechnung rules, and FeRD's own for Factur-X Minimum, Basic WL
     and Extended (compiled, `packages/cli/assets/validation/`).
     It caught BR-DE-18 (the line break after the last Skonto line) that no test of ours had. Run it on
     EVERY profile and syntax, and pass the profile to `toUBL` - it defaults to EN 16931.
   - **CI runs them all on every PR** (`Official validators`): `scripts/validation-set.mjs` writes a real
     invoice (`hard-numbers.ts`) and the maximal one in both profiles and syntaxes, plus two files that
     must FAIL, and a Factur-X Extended invoice with group lines (`grouped.ts`) for the Extended XSD and
     FeRD's Extended schematron (as `jasy validate` runs it - KoSIT has no Extended);
     `scripts/validators.mjs` (root) runs veraPDF, xmllint and the full KoSIT validator with the
     XRechnung configuration over them. Locally: the same two commands, with `VERAPDF`, `KOSIT_JAR`,
     `KOSIT_CONFIG` set (versions and checksums in `.github/workflows/pr.yml`).
   - **Reading foreign invoices**: `scripts/read-corpus.mjs <dir>` reads every file and fails on an extra, a
     warning or a value of the file it cannot find again in the model. CI runs it over the whole KoSIT
     XRechnung test suite (pinned, checksummed); locally run it on the FeRD examples too.
   - **KoSIT reads CII against D16B, not Factur-X.** They differ: D16B holds ONE
     `InvoiceReferencedDocument`, Factur-X any number, so `toCII` refuses a second one for XRechnung. An
     XSD check against our vendored Factur-X schema does not find such a difference; KoSIT does.

A demo render goes to `claude-data/out/<topic>/` and its path is named in the report, every time.

## Working here

Same agreement as the root: phase by phase, Flo approves each gate, Claude commits on its own branch. Comments in
English, short, and about what breaks on the NEXT grab - not about what broke on the last one. The
landing docs (`~/projects/jasy-landing/content/docs/4.invoicing/`) describe this package in English;
every example there is verified against the real library before it goes out.

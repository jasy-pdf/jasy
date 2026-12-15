// Reads a folder of foreign invoices (the KoSIT XRechnung test suite in CI, the FeRD examples locally)
// and fails unless each is read without loss: no extras, no warning, and every value of the file found
// again in the model. A Minimum or Basic WL invoice may lack what EN 16931 requires ("missing-term").
// Then it writes each model back in its own syntax and reads that: it must be the same model. And in
// the other syntax: every figure it states must come back the same.
// Run on the built package: node packages/e-invoice/scripts/read-corpus.mjs <dir> [<dir> ...]
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readInvoice } from "../dist/read/read-invoice.js";
import { parseXmlDocument } from "../dist/read/xml.js";
import { writeCii } from "../dist/write/cii.js";
import { writeUbl } from "../dist/write/ubl.js";
import { foldSkonto } from "../dist/skonto.js";
import { computeInvoice } from "../dist/compute.js";
import { toCII } from "../dist/cii.js";
import { toUBL } from "../dist/ubl.js";
import { isDeepStrictEqual } from "node:util";

/** Values the reader takes as structure, not data: they decide WHERE a value goes. */
const STRUCTURE = [
  /\/TaxScheme\/ID$/, // VAT vs a tax number
  /\/(ApplicableTradeTax|CategoryTradeTax|AppliedTradeTax)\/TypeCode$/, // always VAT
  /\/(AdditionalReferencedDocument|AdditionalDocumentReference|DocumentReference)\/(TypeCode|DocumentTypeCode)$/,
  /\/SpecifiedTaxRegistration\/ID\/@schemeID$/, // VA vs FC
  /\/PartyIdentification\/ID\/@schemeID$/, // SEPA = the creditor id
  /\/(GuidelineSpecifiedDocumentContextParameter\/ID|CustomizationID)$/, // the profile
  /\/@(currencyID|format)$/,
];

function files(dir) {
  if (!existsSync(dir)) {
    console.error(`${dir}: no such folder - is the corpus downloaded?`);
    process.exit(1);
  }
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(xml|pdf)$/i.test(name) ? [path] : [];
  });
}

/** Every scalar of the model as it could have been written: text, number, date in format 102. */
function written(value, into = new Set()) {
  if (value instanceof Uint8Array) into.add(Buffer.from(value).toString("base64"));
  else if (value && typeof value === "object")
    for (const child of Object.values(value)) written(child, into);
  else if (value !== undefined) {
    into.add(String(value));
    for (const line of String(value).split(/\r?\n/)) into.add(line.trim());
    if (typeof value === "number") into.add(`n:${value}`);
    if (/^\d{4}-\d\d-\d\d$/.test(value)) into.add(value.replaceAll("-", ""));
  }
  return into;
}

function lostValues(xml, model) {
  const lost = [];
  const visit = (el, path) => {
    for (const attr of el.attributes) {
      if (!attr.ns && attr.name !== "xmlns") check(attr.value, `${path}/@${attr.name}`);
    }
    if (el.children.length === 0 && el.text.trim()) check(el.text, path);
    for (const child of el.children) visit(child, `${path}/${child.name}`);
  };
  const check = (value, path) => {
    if (STRUCTURE.some((rule) => rule.test(path))) return;
    const text = value.trim();
    if (!text) return; // empty: nothing to find, and Number("") would match any 0
    const note = text.replace(/^#\w+#/, ""); // the UBL note prefix is the subject code
    if ([value, text, note, `n:${Number(text)}`, text.replace(/\s/g, "")].some((v) => model.has(v)))
      return;
    // A text of several lines may come back reordered (Skonto lines go after the human terms).
    const lines = text.split(/\r?\n/).map((line) => line.trim());
    if (lines.length > 1 && lines.every((line) => !line || model.has(line))) return;
    lost.push(`${path} = ${JSON.stringify(text.slice(0, 60))}`);
  };
  const root = parseXmlDocument(xml);
  visit(root, `/${root.name}`);
  return lost;
}

/** Every scalar of a model by its path. */
function flat(value, path = "", into = {}) {
  if (value instanceof Uint8Array) into[path] = Buffer.from(value).toString("base64");
  else if (value && typeof value === "object")
    for (const [key, child] of Object.entries(value))
      flat(child, path ? `${path}.${key}` : key, into);
  else if (value !== undefined) into[path] = value;
  return into;
}

/** The money the invoice states, by path: every total, every VAT group, every line net. */
function figures(invoice) {
  const { vatBreakdown = [], ...totals } = invoice.totals ?? {};
  return flat({
    totals,
    groups: vatBreakdown.map((g) => [g.taxableAmount, g.taxAmount]),
    lines: invoice.lines.map((l) => l.totals?.net),
  });
}

/**
 * Written in the OTHER syntax and read again, every stated figure must be the same. A conversion
 * refused by name (a field the target cannot hold) is honest and only counted; a crash is not.
 */
async function converted(result) {
  const write = result.syntax === "cii" ? toUBL : toCII;
  const profile = result.specification.includes("xrechnung") ? "xrechnung" : "en16931";
  let xml;
  try {
    xml = write(result.invoice, computeInvoice(result.invoice), profile);
  } catch (error) {
    if (error instanceof TypeError) throw error;
    refused++;
    return [];
  }
  const before = figures(result.invoice);
  const after = figures((await readInvoice(xml)).invoice);
  return Object.keys(before)
    .filter((key) => before[key] !== undefined && before[key] !== after[key])
    .map((key) => `${key}: ${before[key]} -> ${after[key]}`);
}

/** What changes when the model is written in its own syntax and read again. */
async function rewritten(result) {
  const write = result.syntax === "cii" ? writeCii : writeUbl;
  let again;
  try {
    again = await readInvoice(write(result.invoice, result.specification));
  } catch (error) {
    return [error.message];
  }
  const before = flat(result.invoice);
  const after = flat(again.invoice);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !isDeepStrictEqual(before[key], after[key]))
    .map((key) => `${key}: ${JSON.stringify(before[key])} -> ${JSON.stringify(after[key])}`);
}

const problems = [];
let read = 0;
let refused = 0;
for (const file of process.argv.slice(2).flatMap(files)) {
  let result;
  try {
    result = await readInvoice(new Uint8Array(readFileSync(file)));
  } catch (error) {
    // A PDF in the examples may be a supporting document, not an invoice.
    if (file.endsWith(".pdf") && error.name === "NotAnInvoiceError") continue;
    problems.push(`${file}: ${error.message}`);
    continue;
  }
  read++;
  const below = result.profile === "minimum" || result.profile === "basic-wl";
  for (const w of result.warnings) {
    if (!(below && w.code === "missing-term")) problems.push(`${file}: ${w.code} ${w.message}`);
  }
  for (const extra of result.extras) problems.push(`${file}: extra ${extra.path} = ${extra.value}`);
  try {
    // The model keeps Skonto as tiers; the file states them as lines of the payment terms.
    const model = written([foldSkonto(result.invoice), result.extras.map((e) => e.value)]);
    for (const lost of lostValues(result.xml, model)) problems.push(`${file}: lost ${lost}`);
    for (const change of await rewritten(result)) problems.push(`${file}: written back, ${change}`);
    for (const change of await converted(result)) problems.push(`${file}: converted, ${change}`);
  } catch (error) {
    problems.push(`${file}: ${error.message}`);
  }
}

console.log(`${read} invoices read, ${read - refused} converted to the other syntax`);
if (read === 0) problems.push("no invoice was read - a wrong folder checks nothing");
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

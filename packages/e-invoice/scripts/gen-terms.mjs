// Generates src/terms.ts: every row of the official Factur-X 1.10.0 / ZUGFeRD 2.6.0 term register,
// sheet "Factur-X CII D25A-1 EXTENDED". Re-run when FeRD publishes a new version:
//   node packages/e-invoice/scripts/gen-terms.mjs "<path>/1_FACTUR-X 1.10.0 - EN FR.xlsx"
// The register ships in the FeRD download (form + captcha, so it is not fetched here). The workbook
// is read with fflate and our own XML reader - no spreadsheet dependency for one table.
import { readFileSync, writeFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { parseXmlDocument } from "../src/read/xml.ts";

const SHEET = "Factur-X CII D25A-1 EXTENDED";
const OUT = new URL("../src/terms.ts", import.meta.url);
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

const source = process.argv[2];
if (!source) throw new Error("usage: node gen-terms.mjs <register.xlsx>");
const zip = unzipSync(readFileSync(source));
const xml = (name) => {
  const entry = zip[name];
  if (!entry) throw new Error(`${name} is missing from the workbook`);
  return parseXmlDocument(strFromU8(entry));
};
const kids = (el, name) => el.children.filter((c) => c.ns === MAIN && c.name === name);
const kid = (el, name) => kids(el, name)[0];
const text = (el) => (el ? el.text + el.children.map(text).join("") : "");

const shared = kids(xml("xl/sharedStrings.xml"), "si").map((si) =>
  // A rich-text string is split into runs; phonetic hints (rPh) are not part of the text.
  si.children
    .filter((c) => c.name === "t" || c.name === "r")
    .map(text)
    .join(""),
);

const sheet = kids(kid(xml("xl/workbook.xml"), "sheets"), "sheet").find(
  (s) => s.attributes.find((a) => a.name === "name")?.value === SHEET,
);
if (!sheet) throw new Error(`sheet "${SHEET}" not found`);
const relId = sheet.attributes.find((a) => a.ns === REL && a.name === "id").value;
const target = xml("xl/_rels/workbook.xml.rels")
  .children.filter((c) => c.ns === PKG_REL)
  .find((r) => r.attributes.find((a) => a.name === "Id")?.value === relId)
  .attributes.find((a) => a.name === "Target").value;

const column = (ref) => {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};
const value = (c) => {
  const type = c.attributes.find((a) => a.name === "t")?.value;
  if (type === "inlineStr") return text(kid(c, "is"));
  const v = kid(c, "v")?.text ?? "";
  return type === "s" ? shared[Number(v)] : v;
};

const rows = kids(kid(xml(`xl/${target.replace(/^\/?xl\//, "")}`), "sheetData"), "row").map(
  (row) => {
    const cells = [];
    for (const c of kids(row, "c")) {
      cells[column(c.attributes.find((a) => a.name === "r").value)] = value(c);
    }
    return cells;
  },
);

// Column positions in the register (row 4 holds the headers; checked below so a reshuffle fails loud).
const COL = {
  leaf: 0,
  id: 5,
  enCardinality: 8,
  name: 9,
  cardinality: 16,
  xpath: 18,
  dataType: 19,
  kind: 20,
  profile: 32,
};
const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const header = rows[3];
const expect = {
  leaf: "BT (YES) or not (NO)",
  id: "ID",
  enCardinality: "EN16931 Semantic Cardinality",
  name: "Business Term",
  cardinality: "EXT PROFILES\nCardinality",
  dataType: "DT",
  kind: "Type",
  profile: "Profile\nFactur-x",
};
for (const [key, title] of Object.entries(expect)) {
  if (clean(header[COL[key]]) !== clean(title)) {
    throw new Error(`column ${COL[key]} should be "${title}", is "${header[COL[key]]}"`);
  }
}

// EN 16931's own cardinality; Extended-only rows have none ("-" or blank in the sheet).
const enCardinality = (r, profile) => {
  const value = clean(r[COL.enCardinality]);
  if (profile === "EXTENDED" || !/^\d\.\.[\dn]$/.test(value)) return "";
  return value;
};

const PROFILES = ["MINIMUM", "BASIC WL", "BASIC", "EN 16931", "EXTENDED"];
const terms = [];
for (const r of rows.slice(4)) {
  const id = clean(r[COL.id]);
  if (!id) continue;
  const leaf = clean(r[COL.leaf]) === "YES";
  const kind = leaf
    ? clean(r[COL.kind]) === "A"
      ? "attribute"
      : "element"
    : id.startsWith("BG")
      ? "group"
      : "structure";
  // The French reform subset (EXTENDED-CTC-FR) is part of EXTENDED for a reader.
  const profile = clean(r[COL.profile]).replace("EXTENDED-CTC-FR", "EXTENDED");
  if (!PROFILES.includes(profile)) throw new Error(`${id}: unknown profile "${profile}"`);
  const path = clean(r[COL.xpath]).replace(/\s/g, "");
  if (!path.startsWith("/rsm:CrossIndustryInvoice")) throw new Error(`${id}: odd path "${path}"`);
  terms.push([
    id,
    kind,
    clean(r[COL.name]).replace(/^\((.*)\)$/, "$1"),
    clean(r[COL.cardinality]),
    enCardinality(r, profile),
    profile,
    clean(r[COL.dataType]),
    path,
  ]);
}

// The paths share long prefixes; one letter each keeps the table at half its size.
const PREFIXES = [
  [
    "L",
    "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:IncludedSupplyChainTradeLineItem",
  ],
  [
    "A",
    "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeAgreement",
  ],
  [
    "D",
    "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeDelivery",
  ],
  [
    "S",
    "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement",
  ],
  ["T", "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction"],
  ["I", "/rsm:CrossIndustryInvoice"],
];
const shorten = (path) => {
  for (const [key, prefix] of PREFIXES) {
    if (path === prefix || path.startsWith(`${prefix}/`))
      return `${key}${path.slice(prefix.length)}`;
  }
  throw new Error(`no prefix for ${path}`);
};
for (const t of terms) t[7] = shorten(t[7]);
const quote = (s) => JSON.stringify(s);
const out = `// Generated by scripts/gen-terms.mjs from the official Factur-X 1.10.0 / ZUGFeRD 2.6.0 term register
// (sheet "${SHEET}"). Do not edit; re-run the script.

/** The lowest Factur-X profile a term appears in. */
export type TermProfile = "MINIMUM" | "BASIC WL" | "BASIC" | "EN 16931" | "EXTENDED";

/**
 * One row of the register. \`term\` and \`attribute\` rows carry data (the register's "BT: YES");
 * \`group\` rows are business groups (BG), \`structure\` rows the CII elements between them.
 */
export interface Term {
  id: string;
  kind: "term" | "attribute" | "group" | "structure";
  name: string;
  /** Cardinality within the parent, as the EXTENDED profile allows it. */
  cardinality: string;
  /** EN 16931's semantic cardinality; empty for a term EN 16931 does not have. */
  enCardinality: string;
  profile: TermProfile;
  /** The register's data type code: T text, I identifier, C code, A amount, P percent, Q quantity, D date ... */
  dataType: string;
  /** Absolute CII path, with the standard prefixes \`rsm\`, \`ram\`, \`udt\`, \`qdt\`. */
  path: string;
}

type Row = [string, Term["kind"], string, string, string, TermProfile, string, string];

const PREFIX: Record<string, string> = ${JSON.stringify(Object.fromEntries(PREFIXES), null, 2)};

const ROWS: Row[] = [
${terms.map((t) => `  [${t.map((v, i) => (i === 1 && v === "element" ? quote("term") : quote(v))).join(", ")}],`).join("\n")}
];

/** Every row of the register, in its order. */
export const TERMS: readonly Term[] = ROWS.map(([id, kind, name, cardinality, enCardinality, profile, dataType, path]) => ({
  id,
  kind,
  name,
  cardinality,
  enCardinality,
  profile,
  dataType,
  path: PREFIX[path[0]!] + path.slice(1),
}));
`;
writeFileSync(OUT, out);
console.log(`${terms.length} rows -> src/terms.ts`);

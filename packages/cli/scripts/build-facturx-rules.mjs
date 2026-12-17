// Compiles the official Factur-X schematron (FeRD / FNFE-MPE, Apache 2.0) of the profiles EN 16931's
// rules do not fit into gzipped SEF for `validate`.
// Usage: node scripts/build-facturx-rules.mjs <ZUGFeRD package>/Schema
//
// The stylesheets read their code lists at run time with document('<profile>_codedb.xml'), relative to
// a file that does not exist once compiled. The list is inlined as a variable instead, so the rules
// carry their codes and a missing file can never turn every code check into a pass or a crash.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const PROFILES = { minimum: "MINIMUM", "basic-wl": "BASIC-WL", extended: "EXTENDED" };

const root = process.argv[2];
if (!root) throw new Error("usage: build-facturx-rules.mjs <ZUGFeRD package>/Schema");
const cli = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "facturx-rules-"));

for (const [profile, name] of Object.entries(PROFILES)) {
  const dir = readdirSync(root, { recursive: true }).find((p) =>
    p.endsWith(`_XSLT_${name}/FACTUR-X_${name}.xslt`),
  );
  if (!dir) throw new Error(`no FACTUR-X_${name}.xslt under ${root}`);
  const xsltPath = join(root, dir);
  const codedbFile = `FACTUR-X_${name}_codedb.xml`;
  const codedb = readFileSync(join(dirname(xsltPath), codedbFile), "utf-8")
    .replace(/<\?xml[^>]*\?>/, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  // Literal attributes are attribute value templates: a brace in a code would be read as XPath.
  if (/[{}]/.test(codedb)) throw new Error(`${codedbFile} holds a brace - escape it first`);

  const call = `document('${codedbFile}')`;
  let xslt = readFileSync(xsltPath, "utf-8");
  if (!xslt.includes(call)) throw new Error(`${name}: no ${call} to inline`);
  xslt = xslt.replaceAll(call, "$facturx-codedb");
  xslt = xslt.replace(
    /(<xsl:stylesheet\b[^>]*>)/,
    `$1\n<xsl:variable name="facturx-codedb">${codedb}</xsl:variable>`,
  );
  if (xslt.includes("document(")) throw new Error(`${name}: a document() call is left`);
  // SaxonJS 2.7 types round(sum(untyped)) as xs:decimal although it is xs:double, and then refuses
  // "div xs:decimal(100)" on it (XPTY0004) - every invoice crashed the Extended rules. Dividing by the
  // integer 100 is the same number and is dispatched on the runtime type.
  xslt = xslt.replaceAll("div xs:decimal(100)", "div 100");

  const source = join(work, `${profile}.xslt`);
  const sef = join(work, `${profile}.sef.json`);
  writeFileSync(source, xslt);
  execFileSync(
    join(cli, "node_modules/.bin/xslt3"),
    [`-xsl:${source}`, `-export:${sef}`, "-nogo"],
    {
      stdio: "inherit",
    },
  );
  const out = join(cli, "assets/validation", `facturx-${profile}.sef.json.gz`);
  writeFileSync(out, gzipSync(readFileSync(sef), { level: 9 }));
  console.log(`${profile}: ${out}`);
}

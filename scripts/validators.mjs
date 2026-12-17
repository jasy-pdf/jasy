// The official validators over the e-invoice validation set (packages/e-invoice/scripts/validation-set.mjs):
// veraPDF for PDF/A-3b, xmllint against the vendored XSDs, the KoSIT validator with the XRechnung
// configuration. Each set has its own expectation, and the `fail/` files must be REJECTED - a validator
// that stopped looking would otherwise pass everything.
// Run: node scripts/validators.mjs <setDir>   (VERAPDF, KOSIT_JAR, KOSIT_CONFIG point at the tools)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const set = process.argv[2];
const { VERAPDF = "verapdf", KOSIT_JAR, KOSIT_CONFIG } = process.env;
if (!set || !KOSIT_JAR || !KOSIT_CONFIG) {
  console.error(
    "usage: KOSIT_JAR=… KOSIT_CONFIG=… [VERAPDF=…] node scripts/validators.mjs <setDir>",
  );
  process.exit(2);
}
const XSD = {
  cii: "packages/e-invoice/schema/cii/Factur-X_1.10.0_EN16931.xsd",
  ubl: "packages/e-invoice/schema/ubl/maindoc/UBL-Invoice-2.1.xsd",
  extended: "packages/e-invoice/schema/cii-extended/Factur-X_1.10.0_EXTENDED.xsd",
};

const files = (dir, ext) =>
  readdirSync(join(set, dir))
    .filter((f) => f.endsWith(ext))
    .map((f) => join(set, dir, f));
const problems = [];
const expect = (ok, file, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${file.slice(set.length + 1)} - ${what}`);
  if (!ok) problems.push(`${file}: ${what}`);
};
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf-8", maxBuffer: 64 << 20 });

// veraPDF: PDF/A-3b, every made PDF compliant, the plain one not.
const compliant = (pdf) => {
  const r = run(VERAPDF, ["-f", "3b", "--format", "xml", pdf]);
  if (!r.stdout.includes("<validationReport")) throw new Error(`veraPDF did not run: ${r.stderr}`);
  return r.stdout.includes('isCompliant="true"');
};
for (const pdf of [...files("accept", ".pdf"), ...files("schema", ".pdf")])
  expect(compliant(pdf), pdf, "PDF/A-3b compliant (veraPDF)");
for (const pdf of files("fail", ".pdf")) expect(!compliant(pdf), pdf, "rejected by veraPDF");

// xmllint: the schemas the library writes against (Factur-X 1.10 for CII, UBL 2.1).
for (const xml of [...files("accept", ".xml"), ...files("schema", ".xml")]) {
  const r = run("xmllint", ["--noout", "--schema", XSD[basename(xml).slice(0, 3)], xml]);
  expect(r.status === 0, xml, `XSD-valid (xmllint)${r.status === 0 ? "" : `\n${r.stderr}`}`);
}

// KoSIT: one report per file. The assessment is the acceptance (a report can be `valid="false"` over a
// rule the configuration only warns about and still accept); `val-xsd` is the schema step.
const kosit = (dir) => {
  const out = mkdtempSync(join(tmpdir(), "kosit-"));
  run("java", [
    "-jar",
    KOSIT_JAR,
    "-s",
    join(KOSIT_CONFIG, "scenarios.xml"),
    "-r",
    KOSIT_CONFIG,
    "-o",
    out,
    ...files(dir, ".xml"),
  ]);
  return (xml) => {
    const report = readFileSync(join(out, `${basename(xml, ".xml")}-report.xml`), "utf-8");
    const reason = [...report.matchAll(/<rep:message[^>]*>([^<]*)/g)]
      .map((m) => m[1])
      .slice(0, 3)
      .join("; ");
    return {
      accepted: /<rep:assessment>\s*<rep:accept\b/.test(report),
      schemaValid: /id="val-xsd" valid="true"/.test(report),
      reason,
    };
  };
};
const accept = kosit("accept");
for (const xml of files("accept", ".xml")) {
  const r = accept(xml);
  expect(r.accepted, xml, `accepted by KoSIT${r.accepted ? "" : `: ${r.reason}`}`);
}
// The maximal invoice's `MARK-…` values break business rules on purpose; only the schema must hold.
// KoSIT reads CII against D16B, which only XRechnung follows - EN 16931 CII is Factur-X (xmllint above).
const schema = kosit("schema");
for (const xml of files("schema", ".xml").filter((f) => !basename(f).startsWith("cii-en16931"))) {
  const r = schema(xml);
  expect(r.schemaValid, xml, `fits the KoSIT schema${r.schemaValid ? "" : `: ${r.reason}`}`);
}
const fail = kosit("fail");
for (const xml of files("fail", ".xml")) expect(!fail(xml).accepted, xml, "rejected by KoSIT");

// Factur-X Extended: KoSIT has no scenario for it. The Extended XSD, and FeRD's Extended schematron
// as `jasy validate` runs it (compiled, packages/cli/assets/validation).
const { validateInvoiceXml } = await import("../packages/cli/dist/core/validate.js");
for (const pdf of files("extended", ".pdf"))
  expect(compliant(pdf), pdf, "PDF/A-3b compliant (veraPDF)");
for (const xml of files("extended", ".xml")) {
  const r = run("xmllint", ["--noout", "--schema", XSD.extended, xml]);
  expect(
    r.status === 0,
    xml,
    `Extended XSD-valid (xmllint)${r.status === 0 ? "" : `\n${r.stderr}`}`,
  );
  const report = validateInvoiceXml(readFileSync(xml, "utf-8"), "facturx-extended");
  const why = report.errors
    .slice(0, 3)
    .map((e) => `${e.id}: ${e.text}`)
    .join("; ");
  expect(
    report.valid,
    xml,
    `valid under the Factur-X Extended rules${report.valid ? "" : `: ${why}`}`,
  );
}
for (const xml of files("extended/fail", ".xml")) {
  const report = validateInvoiceXml(readFileSync(xml, "utf-8"), "facturx-extended");
  expect(!report.valid, xml, "rejected by the Factur-X Extended rules");
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log("\nall validators agree");

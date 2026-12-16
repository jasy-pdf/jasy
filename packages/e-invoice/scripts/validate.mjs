// Reproducible XSD check: generate a sample invoice's CII and validate it against the vendored
// Factur-X EN16931 schema with xmllint. Used in dev/CI to prove `toCII` stays XSD-conformant.
// Run: pnpm --filter @jasy/e-invoice run validate   (builds first; needs `xmllint` on PATH).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toCII } from "../dist/cii.js";
import { computeInvoice } from "../dist/compute.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const invoice = {
  number: "RE-2026-001",
  issueDate: "2026-06-17",
  currency: "EUR",
  buyerReference: "04011000-12345-34",
  seller: {
    name: "Muster GmbH",
    vatId: "DE123456789",
    electronicAddress: { id: "rechnung@muster.de", scheme: "EM" },
    address: { line1: "Hauptstr. 1", city: "Berlin", postCode: "10115", country: "DE" },
  },
  buyer: { name: "Kunde AG", address: { city: "München", postCode: "80331", country: "DE" } },
  lines: [
    {
      name: "Webdesign",
      quantity: 2,
      unit: "C62",
      netUnitPrice: 100,
      vat: { category: "S", ratePercent: 19 },
    },
    {
      name: "Hosting",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 50,
      vat: { category: "S", ratePercent: 7 },
    },
  ],
  payment: {
    means: [{ code: "58", account: { iban: "DE02120300000000202051", bic: "BYLADEM1001" } }],
    terms: [{ dueDate: "2026-07-01" }],
  },
};

const xml = toCII(invoice, computeInvoice(invoice));
const xmlPath = path.join(os.tmpdir(), "zugferd-validate.xml");
fs.writeFileSync(xmlPath, xml);
const xsd = path.join(__dirname, "..", "schema", "cii", "Factur-X_1.10.0_EN16931.xsd");

try {
  execFileSync("xmllint", ["--noout", "--schema", xsd, xmlPath], { stdio: "inherit" });
  console.log("✓ CII output is XSD-valid (Factur-X 1.10 EN16931).");
} catch {
  console.error("✗ XSD validation failed (see xmllint output above).");
  process.exit(1);
}

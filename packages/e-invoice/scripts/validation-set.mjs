// Writes what the official validators check in CI (`scripts/validators.sh`), from the built package:
//   accept/  a real invoice in every profile and syntax, and its ZUGFeRD PDFs - every validator must
//            accept them, business rules included.
//   schema/  the maximal invoice (every field set, `MARK-…` values): its business rules are not real,
//            but its XML must still fit the schema the validators read, and its PDFs must be PDF/A.
//   fail/    two files that MUST be rejected, so a validator that stopped looking turns CI red.
// Run: node packages/e-invoice/scripts/validation-set.mjs <outDir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { computeInvoice, renderZugferd, toCII, toUBL } from "../dist/index.js";
import { Document, Page, Text, renderToBytes } from "@jasy/pdf";
import { hardInvoice } from "../tests/support/hard-numbers.ts";
import { maximalInvoice } from "../tests/support/maximal.ts";

const out = process.argv[2] ?? "validation";
const write = (dir, name, data) => {
  mkdirSync(join(out, dir), { recursive: true });
  writeFileSync(join(out, dir, name), data);
};

// XRechnung in CII holds one preceding invoice (`toCII` refuses more), UBL any number.
const oneBefore = {
  ...maximalInvoice,
  precedingInvoices: maximalInvoice.precedingInvoices.slice(0, 1),
};

for (const [dir, invoice, ciiXrechnung] of [
  ["accept", hardInvoice, hardInvoice],
  ["schema", maximalInvoice, oneBefore],
]) {
  for (const profile of ["en16931", "xrechnung"]) {
    const cii = profile === "xrechnung" ? ciiXrechnung : invoice;
    write(dir, `cii-${profile}.xml`, toCII(cii, computeInvoice(cii), profile));
    write(dir, `ubl-${profile}.xml`, toUBL(invoice, computeInvoice(invoice), profile));
    for (const locale of ["de", "en"]) {
      const { bytes } = await renderZugferd(cii, { profile, locale });
      write(dir, `zugferd-${profile}-${locale}.pdf`, bytes);
    }
  }
}

// A plain PDF claims no PDF/A conformance.
write("fail", "plain.pdf", await renderToBytes(Document([Page([Text("Not PDF/A")])])));
// XRechnung requires the buyer reference (BR-DE-15).
const { buyerReference: _, ...noBuyerRef } = hardInvoice;
write(
  "fail",
  "ubl-xrechnung-no-buyer-reference.xml",
  toUBL(noBuyerRef, computeInvoice(noBuyerRef), "xrechnung"),
);
console.log(`validation set written to ${out}`);

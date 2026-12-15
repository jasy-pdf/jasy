import { writeFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { readInvoiceFile, type ReadResult } from "../core/read.js";
import { describeInvoice } from "../core/detect.js";
import {
  detailLines,
  dueDateOf,
  dueDiffers,
  lineDetailLines,
  lineNet,
  shown,
  summary,
  UNKNOWN_TOTALS,
} from "../core/export.js";

// `jasy read <file> [--xml] [-o out]` - read a ZUGFeRD / XRechnung PDF (or raw XML) and show the actual
// invoice (number, parties, lines, totals) for humans, or dump / save the embedded XML.

const tty = process.stdout.isTTY;
const paint = (c: string, s: string): string => (tty ? `\x1b[${c}m${s}\x1b[0m` : s);
const bold = (s: string): string => paint("1", s);
const dim = (s: string): string => paint("2", s);

export async function readCommand(args: string[]): Promise<void> {
  let file: string | undefined;
  let out: string | undefined;
  let dumpXml = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--xml") dumpXml = true;
    else if (a === "-o" || a === "--out") out = args[++i];
    else if (!a.startsWith("-") && !file) file = a;
  }

  if (!file) {
    console.error("usage: jasy read <file.pdf|file.xml> [--xml] [-o out.xml]");
    process.exitCode = 1;
    return;
  }

  // resolve against where the user actually stood - pnpm scripts cd into the package dir
  const base = process.env.INIT_CWD ?? process.cwd();
  let r: ReadResult;
  try {
    r = await readInvoiceFile(resolve(base, file));
  } catch (e) {
    console.error(`✗ could not read ${file}: ${(e as Error).message}`);
    process.exitCode = 1;
    return;
  }

  if (out) {
    writeFileSync(resolve(base, out), r.xml);
    console.log(`✓ wrote ${r.xml.length} bytes of XML → ${out}`);
    return;
  }
  if (dumpXml) {
    process.stdout.write(r.xml.endsWith("\n") ? r.xml : r.xml + "\n");
    return;
  }

  if (r.error) {
    console.error(`✗ ${basename(file)}: ${r.error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\n✓ ${bold(basename(file))}  ${dim("·")}  ${describeInvoice(r.meta)}\n`);

  const inv = r.invoice;
  if (inv) {
    console.log(`  invoice    ${bold(inv.number)}`);
    const due = dueDateOf(inv);
    console.log(`  date       ${inv.issueDate}${due ? dim(`   due ${due}`) : ""}`);
    console.log(`  from       ${inv.seller.name}`);
    console.log(`  to         ${inv.buyer.name}\n`);
    inv.lines.forEach((l, i) => {
      const left = `  ${[l.quantity, l.unit].filter((v) => v !== undefined).join(" ")}  ${l.name}`;
      console.log(left.padEnd(48) + lineNet(r.totals, inv, i).padStart(12));
      for (const sub of lineDetailLines(l)) console.log(`      ${dim(sub)}`);
    });
    const t = r.totals;
    const s = summary(inv, t);
    console.log("  " + dim("─".repeat(58)));
    console.log(
      `  ${dim("net")} ${shown(s.net)}   ${dim("VAT")} ${shown(s.vat)}   ${bold(`total ${shown(s.gross)} ${inv.currency}`)}`,
    );
    if (dueDiffers(s)) console.log(`  ${dim("due")}   ${bold(`${shown(s.due)} ${inv.currency}`)}`);
    // The same lines the TXT export prints - one source, so the two views cannot drift apart.
    const details = detailLines(inv, t);
    if (details.length) {
      console.log("");
      for (const line of details) console.log(line ? `  ${dim(line)}` : "");
    }
    printFindings(r);
    console.log(`\n  ${dim("→ --xml print the XML · -o <file> save it · jasy validate <file>")}`);
  } else {
    console.log(`  source     ${r.isPdf ? "PDF - embedded XML extracted" : "raw XML"}`);
    console.log(`  guideline  ${r.meta.guideline ?? "-"}`);
    console.log(`  XML        ${r.xml.length} bytes`);
    console.log(`\n  ${dim("→ --xml print the XML · -o <file> save it")}`);
  }
}

/** What the reader noticed, and what the file says that no standard has a place for. */
function printFindings(r: ReadResult): void {
  const warnings = r.read?.warnings ?? [];
  const extras = r.read?.extras ?? [];
  const unknown = r.invoice && Object.values(summary(r.invoice, r.totals)).includes(undefined);
  if (!warnings.length && !extras.length && !unknown) return;
  console.log("");
  if (unknown) console.log(`  ${paint("33", "!")} ${UNKNOWN_TOTALS}`);
  for (const w of warnings) console.log(`  ${paint("33", "!")} ${w.message} ${dim(`[${w.code}]`)}`);
  for (const e of extras) console.log(`  ${dim(`+ ${e.path} = ${e.value} (line ${e.line})`)}`);
}

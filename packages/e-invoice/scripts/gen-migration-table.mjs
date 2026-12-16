// Writes the rc.1 -> rc.2 migration table into README.md, between its two markers, from the ONE list in
// src/migration.ts. tests/migration-docs.test.ts fails while the two differ. Re-run after a change:
//   node packages/e-invoice/scripts/gen-migration-table.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MOVED_IN_RC2 } from "../src/migration.ts";

const README = new URL("../README.md", import.meta.url);
const START = /<!-- migration-table:[^>]*-->\n/;
const END = "<!-- /migration-table -->";

/** The table as Markdown: rc.1 field, rc.2 field, what else to know. */
export function migrationTable() {
  const rows = MOVED_IN_RC2.map(
    (f) =>
      `| \`${f.was}\`${f.wasType ? ` (a ${f.wasType})` : ""} | ${f.now.startsWith("(") ? f.now : `\`${f.now}\``} | ${f.note ?? ""} |`,
  );
  return ["| rc.1 | rc.2 | Note |", "| --- | --- | --- |", ...rows].join("\n") + "\n";
}

/** The README with the table put in its place. */
export function withTable(readme) {
  const start = START.exec(readme);
  const end = readme.indexOf(END);
  if (!start || end === -1) throw new Error("README.md has no migration-table markers");
  // Blank lines around the table, as the formatter writes it.
  return `${readme.slice(0, start.index + start[0].length)}\n${migrationTable()}\n${readme.slice(end)}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(README, withTable(readFileSync(README, "utf8")));
  console.log(`wrote the table into ${fileURLToPath(README)}`);
}

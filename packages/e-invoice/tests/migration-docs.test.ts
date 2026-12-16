import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
// @ts-expect-error - a plain .mjs script without types
import { withTable } from "../scripts/gen-migration-table.mjs";

describe("the migration table in the README", () => {
  it("is the one in src/migration.ts (node packages/e-invoice/scripts/gen-migration-table.mjs)", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    // The formatter pads the cells; what counts is what is in them.
    const cells = (text: string) => text.replace(/ *\| */g, "|").replace(/\|-+/g, "|-");
    expect(cells(readme)).toBe(cells(withTable(readme)));
  });
});

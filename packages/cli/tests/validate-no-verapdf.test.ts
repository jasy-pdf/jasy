import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { renderZugferd } from "@jasy/e-invoice";

// Without veraPDF the CLI checks the rules and the PDF/A-3 structure, not ISO 19005 in full - and
// says so in the verdict, never a bare VALID.
vi.mock("../src/core/verapdf.ts", async (original) => ({
  ...(await original<typeof import("../src/core/verapdf.ts")>()),
  findVerapdf: () => undefined,
}));
const { validateCommand } = await import("../src/commands/validate.ts");

const invoice = {
  number: "RE-1",
  issueDate: "2026-06-19",
  currency: "EUR",
  seller: {
    name: "M GmbH",
    vatId: "DE123456789",
    address: { city: "Berlin", postCode: "10115", country: "DE" },
  },
  buyer: { name: "K AG", address: { city: "Bonn", postCode: "53113", country: "DE" } },
  lines: [
    {
      name: "Service",
      quantity: 1,
      unit: "C62",
      netUnitPrice: 100,
      vat: { category: "S" as const, ratePercent: 19 },
    },
  ],
};

describe("jasy validate without veraPDF", () => {
  let logs: string[];
  let file: string;
  beforeEach(async () => {
    logs = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.join(" ")));
    file = join(tmpdir(), "jasy-no-vera.pdf");
    writeFileSync(file, (await renderZugferd(invoice)).bytes);
    process.exitCode = 0;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(file, { force: true });
    process.exitCode = 0;
  });

  it("calls a valid PDF valid as far as checked, and names what is missing", async () => {
    await validateCommand([file]);
    expect(logs.join("\n")).toContain(
      "VALID as far as checked - the full PDF/A check needs veraPDF",
    );
    expect(process.exitCode).toBe(0);
  });

  it("marks the JSON report incomplete", async () => {
    await validateCommand([file, "--json"]);
    const report = JSON.parse(logs.join("\n"));
    expect(report).toMatchObject({ valid: true, complete: false, veraPdf: { available: false } });
  });
});

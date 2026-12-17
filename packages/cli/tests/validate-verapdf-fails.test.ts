import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { renderZugferd } from "@jasy/e-invoice";

// veraPDF is installed but its run fails (no Java, a crash): that is said as a failure, never as
// "not installed" - the install hint would send the user the wrong way.
vi.mock("../src/core/verapdf.ts", async (original) => ({
  ...(await original<typeof import("../src/core/verapdf.ts")>()),
  findVerapdf: () => "/opt/verapdf/verapdf",
  runVeraPdf: () => {
    throw new Error("Java not found");
  },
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

describe("jasy validate when veraPDF fails to run", () => {
  let logs: string[];
  let file: string;
  beforeEach(async () => {
    logs = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.join(" ")));
    file = join(tmpdir(), "jasy-vera-fails.pdf");
    writeFileSync(file, (await renderZugferd(invoice)).bytes);
    process.exitCode = 0;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(file, { force: true });
    process.exitCode = 0;
  });

  it("says it failed, with the reason, and not how to install it", async () => {
    await validateCommand([file]);
    const out = logs.join("\n");
    expect(out).toContain("failed to run: Java not found");
    expect(out).toContain("VALID as far as checked - veraPDF failed to run");
    expect(out).not.toContain("jasy verapdf --install");
  });

  it("reports the failure in JSON, available and incomplete", async () => {
    await validateCommand([file, "--json"]);
    const report = JSON.parse(logs.join("\n"));
    expect(report).toMatchObject({
      complete: false,
      veraPdf: { available: true, error: "Java not found" },
    });
  });
});

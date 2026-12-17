import { describe, expect, it } from "vitest";

// Every consumer pays the binding tables on import - the CLI once took 7 s per file for them.
describe("loading the model", () => {
  it("builds the binding tables in well under a second", async () => {
    await import("../../src/terms.ts"); // the register itself is data, not what is measured
    const start = performance.now();
    await import("../../src/model/binding.ts");
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

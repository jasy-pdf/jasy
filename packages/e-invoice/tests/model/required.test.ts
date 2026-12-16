import { describe, it, expect } from "vitest";
import { REQUIRED } from "../../src/model/required.ts";
// @ts-expect-error - a plain .mjs script without types
import { requiredFields } from "../../scripts/gen-required.mjs";

describe("the required fields the reader checks", () => {
  it("are the ones the model's types require (else run scripts/gen-required.mjs)", () => {
    expect(REQUIRED).toEqual(requiredFields());
  });

  it("include the invoice's own, a party's and an allowance's", () => {
    expect(REQUIRED["."]).toEqual(["number", "issueDate", "currency", "seller", "buyer", "lines"]);
    expect(REQUIRED["buyer.address"]).toEqual(["country"]);
    expect(REQUIRED["allowancesCharges[]"]).toEqual(["isCharge", "vat"]);
  });
});

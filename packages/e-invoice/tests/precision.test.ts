import { describe, it, expect } from "vitest";
import { fromNumber, round, toDecimalString as text } from "@jasy/decy";
import { cents, MODE, PRECISION, precise, unitPrice } from "../src/money.ts";
import { computeInvoice } from "../src/compute.ts";
import { toCII } from "../src/cii.ts";
import type { Invoice } from "../src/invoice.ts";
import { hardInvoice } from "./support/hard-numbers.ts";

// decy computes with up to 30 decimals and a product adds its factors' decimals: a price of 16
// decimals times a quantity of 15 crashed. Every quantity, price and rate enters with PRECISION
// decimals at most - more than any bank keeps - so no product of them can reach the limit.

const line = (netUnitPrice: number, quantity: number): Invoice => ({
  ...hardInvoice,
  allowancesCharges: [],
  lines: [{ ...hardInvoice.lines[0]!, netUnitPrice, quantity, allowancesCharges: undefined }],
});

describe("numbers enter with PRECISION decimals", () => {
  it("is ten", () => expect(PRECISION).toBe(10));

  it.each([
    [1e-16, 1e-15],
    [1.234567890123456e-15, 3],
    [0.123456789012345, 0.123456789012345],
    [1e-31, 1],
    [123456.7890123456, 98765.4321098765],
  ])("computes price %s x quantity %s without breaking", (price, quantity) => {
    expect(() => computeInvoice(line(price, quantity))).not.toThrow();
    expect(() => toCII(line(price, quantity), computeInvoice(line(price, quantity)))).not.toThrow();
  });

  it("rounds the eleventh decimal half away from zero, from the number's decimal text", () => {
    expect(text(precise(0.12345678905))).toBe("0.1234567891");
    expect(text(precise(-0.12345678905))).toBe("-0.1234567891");
    expect(text(precise(0.12345678904999))).toBe("0.123456789");
    expect(text(precise(1.234567890123456e-15))).toBe("0");
    expect(text(precise(1e21))).toBe("1000000000000000000000");
    expect(text(precise(19))).toBe("19");
  });

  it("rounds a cent once, from the text, never twice", () => {
    expect(text(cents(4.515))).toBe("4.52");
    expect(text(cents(0.0049999999995))).toBe("0.00");
    expect(text(cents(1e-31))).toBe("0.00");
  });

  it("writes the price it computed with", () => {
    expect(text(unitPrice(0.01146))).toBe("0.01146");
    expect(text(unitPrice(1.123456789012))).toBe("1.123456789");
    const xml = toCII(line(1.123456789012, 1), computeInvoice(line(1.123456789012, 1)));
    expect(xml).toContain("<ram:ChargeAmount>1.123456789</ram:ChargeAmount>");
  });
});

describe("the rounding is decy's, digit for digit", () => {
  it("agrees with decy wherever decy can read the number (20,000 numbers, seeded)", () => {
    let seed = 1802;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 20_000; i++) {
      const magnitude = 10 ** Math.floor(random() * 16 - 8);
      const value = (random() - 0.5) * magnitude;
      const exact = fromNumber(value);
      if (exact.scale > 30) continue;
      expect(text(cents(value)), String(value)).toBe(text(round(exact, { scale: 2, mode: MODE })));
      const ten = text(round(exact, { scale: PRECISION, mode: MODE }));
      expect(text(precise(value)), String(value)).toBe(
        ten.includes(".") ? ten.replace(/\.?0+$/, "") : ten,
      );
    }
  });
});

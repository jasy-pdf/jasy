import { add, decimal, negate, round, toDecimalString, type Decimal } from "@jasy/decy";

// The ONE boundary between the user's numbers and exact money. A JS number cannot hold 4.515 (it
// stores 4.51499999...), so every amount becomes a Decimal here, once, from its shortest text, and
// the arithmetic never touches a float again. Rounding a value that went through float math in
// between rounds the float, not the money.

/** EN 16931 rounds half away from zero (commercial rounding). */
export const MODE = "halfAwayFromZero";

/**
 * Decimals a quantity, a price or a rate keeps - more than any bank does. decy computes with at most
 * 30 and a product adds its factors' decimals, so price x quantity x base quantity must stay below.
 */
export const PRECISION = 10;

/** An amount to the cent - every amount BR-DEC limits to two decimals, stated or derived. */
export function cents(value: Decimal | number): Decimal {
  return typeof value === "number" ? atScale(value, 2) : round(value, { scale: 2, mode: MODE });
}

/** A quantity, a price or a rate, to PRECISION decimals, in its shortest form (`1.5`, not `1.5000000000`). */
export function precise(value: number): Decimal {
  const text = toDecimalString(atScale(value, PRECISION));
  return decimal(text.includes(".") ? text.replace(/\.?0+$/, "") : text);
}

/**
 * `value` rounded half away from zero to `scale` decimals, ONCE and from its shortest decimal text
 * (the digits `String(value)` shows): no float rounding, and no limit on the digits it starts with.
 */
function atScale(value: number, scale: number): Decimal {
  const [mantissa, exponent = "0"] = String(Math.abs(value)).split("e");
  const [whole, fraction = ""] = mantissa!.split(".");
  const digits = whole! + fraction;
  const point = whole!.length + Number(exponent); // where the decimal point falls in `digits`
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(point, 1);
  const integer = padded.slice(0, at);
  const kept = padded.slice(at, at + scale).padEnd(scale, "0"); // exactly `scale` decimals
  let result = decimal(kept ? `${integer}.${kept}` : integer);
  // The first dropped digit decides: 5 or more rounds away from zero, as EN 16931 does.
  if ((padded[at + scale] ?? "0") >= "5")
    result = add(result, decimal(`0.${"0".repeat(scale - 1)}1`));
  return value < 0 ? negate(result) : result;
}

/**
 * A unit price (BT-146) as stated, with at least two decimals and at most PRECISION. The standard
 * sets no limit, and a price is the seller's - rounding 0.01146 to 0.0115 bills a different one. A DERIVED line net
 * is computed from exactly the price written, so what we author never contradicts itself
 * (PEPPOL-EN16931-R120); a received invoice keeps the net it states.
 */
export function unitPrice(value: number): Decimal {
  const price = precise(value);
  return price.scale < 2 ? round(price, { scale: 2, mode: MODE }) : price;
}

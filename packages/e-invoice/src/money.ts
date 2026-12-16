import { fromNumber, round, type Decimal } from "@jasy/decy";

// The ONE boundary between the user's numbers and exact money. A JS number cannot hold 4.515 (it
// stores 4.51499999...), so every amount becomes a Decimal here, once, from its shortest text, and
// the arithmetic never touches a float again. Rounding a value that went through float math in
// between rounds the float, not the money.

/** EN 16931 rounds half away from zero (commercial rounding). */
export const MODE = "halfAwayFromZero";

/** An amount to the cent - every amount BR-DEC limits to two decimals, stated or derived. */
export function cents(value: Decimal | number): Decimal {
  return round(typeof value === "number" ? fromNumber(value) : value, { scale: 2, mode: MODE });
}

/**
 * A unit price (BT-146) exactly as stated, with at least two decimals. The standard sets no limit,
 * and a price is the seller's - rounding 0.01146 to 0.0115 bills a different one. A DERIVED line net
 * is computed from exactly the price written, so what we author never contradicts itself
 * (PEPPOL-EN16931-R120); a received invoice keeps the net it states.
 */
export function unitPrice(value: number): Decimal {
  const price = fromNumber(value);
  return price.scale < 2 ? round(price, { scale: 2, mode: MODE }) : price;
}

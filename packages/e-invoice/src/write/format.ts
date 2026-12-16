import { toDecimalString } from "@jasy/decy";
import { toBase64 } from "../attachment.ts";
import { cents, precise, unitPrice } from "../money.ts";
import { BINDINGS } from "../model/binding.ts";

/**
 * A model value as the XML text of its term. An amount is written to the cent, a unit price with
 * two to four decimals (`money.ts`), a date as YYYYMMDD (format 102, CII) or as it is (ISO, UBL).
 */
export function formatValue(
  value: unknown,
  dataType: string,
  dates: "102" | "iso" = "102",
): string {
  if (value instanceof Uint8Array) return toBase64(value);
  if (typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (dataType === "A") return toDecimalString(cents(value));
    if (dataType === "U") return toDecimalString(unitPrice(value));
    // A quantity or a rate as it is computed with; xs:decimal has no exponent: 1e-7 is 0.0000001.
    return toDecimalString(precise(value));
  }
  const text = String(value);
  return dataType === "D" && dates === "102" ? text.replace(/-/g, "") : text;
}

/** The register's data type of every model field the CII binding reaches, alternatives split. */
const DATA_TYPES: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const rows of BINDINGS.values()) {
    for (const { term, binding } of rows) {
      if (!("path" in binding)) continue;
      for (const path of binding.path.split(" | ")) map.set(path, term.dataType);
    }
  }
  // XRechnung's third-party payment (BG-DEX-09) is UBL only.
  map.set("thirdPartyPayments[].amount", "A");
  return map;
})();

/** The data type of a model field (`lines[].netUnitPrice` -> "U"); "" for one without a term. */
export const dataTypeOf = (modelPath: string): string => DATA_TYPES.get(modelPath) ?? "";

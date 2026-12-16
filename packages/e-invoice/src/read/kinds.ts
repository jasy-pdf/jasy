// How the text of an element becomes the value of a model field. CII decides it from the register's
// data type; UBL, which has no register, from the model field the same term lands in.

import { BINDINGS } from "../model/binding.ts";
import type { Term } from "../terms.ts";
import type { ValueKind } from "./values.ts";

const NUMERIC_TYPES = new Set(["Q", "U", "P", "A", "XR"]);
/** Numbers the register types as a code, an identifier or not at all. */
const NUMBER_FIELDS = new Set([
  "type",
  "allowancesCharges[].sequence",
  "thirdPartyCharges[].amount",
]);

/** How the text of a register row becomes the value of a model field. */
export function valueKind(term: Term, modelPath: string): ValueKind {
  const field = modelPath.split(".").pop()!;
  if (term.dataType === "XI" || field === "isCharge") return "boolean";
  if (term.dataType === "B") return "binary";
  if (term.dataType === "D") return "date";
  if (NUMERIC_TYPES.has(term.dataType) || NUMBER_FIELDS.has(modelPath)) return "number";
  if (field === "category") return "vat-category";
  return "text";
}

/** The kind of every model field the CII binding reaches; `[]` steps kept, alternatives split. */
const BY_MODEL_PATH: ReadonlyMap<string, ValueKind> = (() => {
  const map = new Map<string, ValueKind>();
  for (const rows of BINDINGS.values()) {
    for (const { term, binding } of rows) {
      if (!("path" in binding)) continue;
      for (const path of binding.path.split(" | ")) map.set(path, valueKind(term, path));
    }
  }
  return map;
})();

/** Fields only the UBL of XRechnung carries (BG-DEX-09). */
const UBL_ONLY: Record<string, ValueKind> = {
  "thirdPartyPayments[].type": "text",
  "thirdPartyPayments[].amount": "number",
  "thirdPartyPayments[].description": "text",
  "payment.means[].card.network": "text",
};

export function kindOfField(modelPath: string): ValueKind | undefined {
  const generic = modelPath.replace(/vatExemptionReasons\.[A-Z]+\./, "vatExemptionReasons.");
  return BY_MODEL_PATH.get(generic) ?? UBL_ONLY[generic];
}

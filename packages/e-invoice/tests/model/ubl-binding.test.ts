import { describe, it, expect } from "vitest";
import { BINDINGS } from "../../src/model/binding.ts";
import {
  UBL_ADDITIONAL,
  UBL_FIELDS,
  UBL_LIST_ELEMENTS,
  UBL_SINGLE_ENTRY,
  UBL_SYNTAX,
} from "../../src/model/ubl-binding.ts";
import { modelType } from "../support/model-type.ts";
import { readSchema } from "../support/ubl-schema.ts";

/**
 * The UBL binding has no register of its own; it is held to the CII one (every EN 16931 field has a
 * UBL place), to the model, and to the UBL 2.1 schema.
 */

const ublTargets = [
  ...UBL_FIELDS.values(),
  ...Object.values(UBL_ADDITIONAL.byType).flatMap(({ id, scheme }) =>
    scheme ? [id, scheme] : [id],
  ),
].flatMap((path) => path.split(" | "));

/** EN fields UBL carries without an element of their own, and why. */
const NOT_AN_ELEMENT: Record<string, string> = {
  "notes[].subjectCode": "BT-21 is the #CODE# prefix of the note text",
  "payment.creditorId": "BT-90 is a seller's or payee's PartyIdentification with scheme SEPA",
  "project.name": "UBL's ProjectReference has an ID only",
  "seller.contacts[].department":
    "CII may name a department as the contact point; UBL has Contact/Name",
  "buyer.contacts[].department":
    "CII may name a department as the contact point; UBL has Contact/Name",
  "lines[].grossPrice.baseQuantity.value": "UBL has one BaseQuantity, the price's (BT-149)",
  "lines[].grossPrice.baseQuantity.unit": "UBL has one BaseQuantity, the price's (BT-150)",
};

describe("every EN 16931 field has a UBL place", () => {
  it("covers what the CII binding reaches in EN 16931", () => {
    const en = new Set<string>();
    for (const rows of BINDINGS.values()) {
      for (const { term, binding } of rows) {
        if (term.profile === "EXTENDED" || !("path" in binding)) continue;
        for (const path of binding.path.split(" | ")) en.add(path);
      }
    }
    const missing = [...en].filter(
      (path) => !ublTargets.includes(path) && !(path in NOT_AN_ELEMENT),
    );
    expect(missing).toEqual([]);
  });

  it("names no exception that has an element after all", () => {
    expect(Object.keys(NOT_AN_ELEMENT).filter((path) => ublTargets.includes(path))).toEqual([]);
  });
});

describe("every UBL target is a field of Invoice", () => {
  const { problem } = modelType();

  it("resolves every path, list for list", () => {
    const XRECHNUNG_ONLY = /^thirdPartyPayments\[\]/;
    const wrong = ublTargets.flatMap((path) => {
      const found = problem(path);
      return found ? [`${path}: ${found}`] : [];
    });
    expect(wrong).toEqual([]);
    expect(ublTargets.some((path) => XRECHNUNG_ONLY.test(path))).toBe(true);
  });

  it("has one list element per list step", () => {
    const wrong = [...UBL_FIELDS].flatMap(([ubl, model]) =>
      model.split(" | ").flatMap((path) => {
        const steps = path.split(".").slice(0, -1);
        let prefix = "";
        let lists = 0;
        for (const step of steps) {
          prefix = prefix ? `${prefix}.${step}` : step;
          if (step.endsWith("[]") && !UBL_SINGLE_ENTRY.has(prefix)) lists++;
        }
        const elements = [...UBL_LIST_ELEMENTS].filter(
          (list) => ubl === list || ubl.startsWith(`${list}/`),
        ).length;
        // A field of a repeated element may collapse into one model value (BT-83 in each PaymentMeans).
        return lists <= elements ? [] : [`${ubl} -> ${path}: ${lists} lists, ${elements} elements`];
      }),
    );
    expect(wrong).toEqual([]);
  });
});

describe("every UBL path exists in the UBL 2.1 schema", () => {
  const { typeOf, orderOf } = readSchema();

  const problem = (path: string): string | undefined => {
    const steps = path
      .split("/")
      .slice(2)
      .filter((step) => !step.startsWith("@"));
    let type = typeOf.get("Invoice");
    for (const step of steps) {
      const name = step.replace(/^\w+:/, "");
      if (!(orderOf.get(type ?? "") ?? []).includes(name)) return `${type} has no ${name}`;
      type = typeOf.get(name);
    }
  };

  it("resolves every field, list and syntax element", () => {
    const paths = [...UBL_FIELDS.keys(), ...UBL_LIST_ELEMENTS, ...UBL_SYNTAX.keys()];
    // XRechnung's extension adds cac:SubInvoiceLine, which UBL 2.1 does not declare.
    const wrong = paths.flatMap((path) => {
      const found = problem(path);
      return found ? [`${path}: ${found}`] : [];
    });
    expect(wrong).toEqual([]);
  });

  it("refuses a path the schema does not have", () => {
    expect(problem("/Invoice/cac:AccountingSupplierParty/cac:Party/cbc:Nonsense")).toBeDefined();
  });
});

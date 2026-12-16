import { describe, it, expect } from "vitest";
import { TERMS } from "../../src/terms.ts";
import {
  ADDITIONAL_DOCUMENT,
  ADDITIONAL_TYPES,
  BINDINGS,
  bindingOf,
  carriesData,
  LIST_ELEMENTS,
  OVERFLOW,
  PER_CATEGORY,
} from "../../src/model/binding.ts";
import { valueKind } from "../../src/read/kinds.ts";
import { modelType } from "../support/model-type.ts";

/**
 * The model against the Factur-X EXTENDED register: every row that carries data has a field, every
 * field the binding names exists in the `Invoice` type, and every element the register lets repeat is
 * a list there. A term without a place is a term the reader would drop.
 */

const data = TERMS.filter(carriesData);
const bound = data.flatMap((term) => {
  const binding = bindingOf(term);
  return binding && "path" in binding
    ? binding.path.split(" | ").map((path) => ({ term, path }))
    : [];
});

describe("every register row has a place", () => {
  it("binds or names as syntax every data row", () => {
    const gaps = data.filter((term) => !bindingOf(term)).map((term) => `${term.id} ${term.path}`);
    expect(gaps).toEqual([]);
  });

  it("covers the three structure rows that carry data", () => {
    for (const id of ["BT-11-0", "BT-84-0", "BT-186-00"]) {
      const term = TERMS.find((t) => t.id === id)!;
      expect(bindingOf(term), id).toHaveProperty("path");
    }
  });
});

describe("every bound path is a field of Invoice", () => {
  const { problem, typeOf } = modelType();

  it("resolves every path, list for list", () => {
    const wrong = bound.flatMap(({ term, path }) => {
      const found = problem(path);
      return found ? [`${term.id} ${path}: ${found}`] : [];
    });
    expect(wrong).toEqual([]);
  });

  it("reads each value as the type of its field", () => {
    const as: Record<string, string> = {
      number: "number",
      boolean: "boolean",
      binary: "Uint8Array<ArrayBufferLike>",
      "vat-category": "VatCategory",
      text: "string",
      date: "string",
    };
    const wrong = bound.flatMap(({ term, path }) => {
      const kind = valueKind(term, path);
      return typeOf(path) === as[kind]
        ? []
        : [`${term.id} ${path}: read as ${kind}, typed ${typeOf(path)}`];
    });
    expect(wrong).toEqual([]);
  });

  it("resolves the overflow lists", () => {
    const paths = Object.values(OVERFLOW).flatMap(({ list, set = {}, fields }) => [
      ...Object.keys(set).map((field) => `${list}.${field}`),
      ...fields.map(([, field]) => `${list}.${field}`),
    ]);
    expect(paths.flatMap((path) => problem(path) ?? [])).toEqual([]);
  });
});

describe("what the register lets repeat is a list", () => {
  it("has one list step per repeatable element above the term", () => {
    const wrong = bound.flatMap(({ term, path }) => {
      // EN binds a party identifier without a scheme to ram:ID and one with a scheme to the repeatable GlobalID: one list.
      if (term.path.endsWith("TradeParty/ram:ID") && path.endsWith("identifiers[].id")) return [];
      // Repeated per breakdown group, kept once per category: one list fewer.
      const perCategory =
        term.path.startsWith(`${PER_CATEGORY}/`) && !path.startsWith("totals.vatBreakdown[]");
      const expected =
        [...LIST_ELEMENTS].filter((list) => term.path === list || term.path.startsWith(`${list}/`))
          .length - (perCategory ? 1 : 0);
      const actual = path.split("[]").length - 1;
      return actual === expected
        ? []
        : [`${term.id} ${term.cardinality} ${path}: ${actual} lists, expected ${expected}`];
    });
    expect(wrong).toEqual([]);
  });

  it("knows the line, a contact and a seller id as lists, a VAT id not", () => {
    const L =
      "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:IncludedSupplyChainTradeLineItem";
    const seller =
      "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeAgreement/ram:SellerTradeParty";
    expect(LIST_ELEMENTS.has(L)).toBe(true);
    expect(LIST_ELEMENTS.has(`${seller}/ram:DefinedTradeContact`)).toBe(true);
    expect(LIST_ELEMENTS.has(`${seller}/ram:GlobalID`)).toBe(true);
    expect(LIST_ELEMENTS.has(`${seller}/ram:SpecifiedTaxRegistration`)).toBe(false);
  });
});

describe("one CII path, one model path", () => {
  it("holds for every path but the header's additional document", () => {
    const ambiguous = [...BINDINGS].flatMap(([path, rows]) => {
      const targets = new Set(rows.map(({ binding }) => ("path" in binding ? binding.path : "")));
      return targets.size > 1 && !path.startsWith(`${ADDITIONAL_DOCUMENT}/`) ? [path] : [];
    });
    expect(ambiguous).toEqual([]);
  });

  it("tells the additional document's three terms apart by a type code", () => {
    const lists = new Set(Object.values(ADDITIONAL_TYPES));
    const targets = (BINDINGS.get(`${ADDITIONAL_DOCUMENT}/ram:IssuerAssignedID`) ?? []).map(
      ({ binding }) => ("path" in binding ? binding.path.split(".")[0] : ""),
    );
    expect(new Set(targets)).toEqual(lists);
  });
});

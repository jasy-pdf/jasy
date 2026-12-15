import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { TERMS, type Term } from "../../src/terms.ts";
import { bindingOf, carriesData, OVERFLOW, PER_CATEGORY } from "../../src/model/binding.ts";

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
  const file = fileURLToPath(new URL("../../src/model/invoice.ts", import.meta.url));
  const program = ts.createProgram([file], {
    strict: true,
    noEmit: true,
    allowImportingTsExtensions: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file)!;
  const declaration = source.statements.find(
    (node): node is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(node) && node.name.text === "Invoice",
  )!;

  const property = (type: ts.Type, name: string) => {
    const options = type.isUnion() ? type.types : [type];
    for (const option of options) {
      const symbol = option.getProperty(name);
      if (symbol)
        return checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(symbol, source));
    }
  };

  /** Walks a model path through the type; `undefined` when it resolves, else what is wrong. */
  const problem = (path: string): string | undefined => {
    let type = checker.getTypeAtLocation(declaration);
    for (const step of path.split(".")) {
      const list = step.endsWith("[]");
      const name = list ? step.slice(0, -2) : step;
      // Keyed by VAT category: the next step is the record's value.
      if (name === "vatExemptionReasons") {
        type = property(property(type, name)!, "E")!;
        continue;
      }
      const next = property(type, name);
      if (!next) return `no field "${name}"`;
      if (checker.isArrayType(next) !== list) return `"${name}" is ${list ? "not " : ""}a list`;
      type = list ? checker.getTypeArguments(next as ts.TypeReference)[0]! : next;
    }
  };

  it("resolves every path, list for list", () => {
    const wrong = bound.flatMap(({ term, path }) => {
      const found = problem(path);
      return found ? [`${term.id} ${path}: ${found}`] : [];
    });
    expect(wrong).toEqual([]);
  });

  it("resolves the overflow lists", () => {
    expect(Object.values(OVERFLOW).map(problem).filter(Boolean)).toEqual([]);
  });
});

describe("what the register lets repeat is a list", () => {
  const repeats = (term: Term) => /\.\.(n|[2-9])$/.test(term.cardinality);
  const LINE = /IncludedSupplyChainTradeLineItem$/;
  // An element that may occur twice, holding two terms told apart by an attribute (VAT id / tax
  // number by schemeID, BT-110 / BT-111 by currencyID), is two fields, not a list.
  const toldApart = (term: Term) => {
    const under = data.filter((o) => o.path === term.path || o.path.startsWith(`${term.path}/`));
    return (
      term.cardinality.endsWith("..2") && new Set(under.map((o) => o.path)).size < under.length
    );
  };
  const lists = [
    ...new Set(
      TERMS.filter(
        (t) =>
          repeats(t) &&
          !LINE.test(t.path) &&
          !(t.path in OVERFLOW) &&
          t.path !== PER_CATEGORY &&
          !toldApart(t),
      ).map((t) => t.path),
    ),
  ];

  it("has one list step per repeatable ancestor", () => {
    const wrong = bound.flatMap(({ term, path }) => {
      // EN binds a party identifier without a scheme to ram:ID and one with a scheme to the repeatable GlobalID: one list.
      if (term.path.endsWith("TradeParty/ram:ID") && path.endsWith("identifiers[].id")) return [];
      const inLine = term.path.includes("/ram:IncludedSupplyChainTradeLineItem/");
      const perGroup =
        term.path.startsWith(`${PER_CATEGORY}/`) && path.startsWith("totals.vatBreakdown[]");
      const expected =
        lists.filter((list) => term.path === list || term.path.startsWith(`${list}/`)).length +
        (inLine ? 1 : 0) +
        (perGroup ? 1 : 0);
      const actual = path.split("[]").length - 1;
      return actual === expected
        ? []
        : [`${term.id} ${term.cardinality} ${path}: ${actual} lists, expected ${expected}`];
    });
    expect(wrong).toEqual([]);
  });
});

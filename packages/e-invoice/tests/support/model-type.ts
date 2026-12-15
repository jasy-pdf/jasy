import { fileURLToPath } from "node:url";
import ts from "typescript";

/** Walks model paths (`lines[].vat.category`) through the `Invoice` type, with the TS compiler. */
export function modelType() {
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

  /** The type at the end of the path, or what is wrong on the way. */
  const resolve = (path: string): { type: string } | { problem: string } => {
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
      if (!next) return { problem: `no field "${name}"` };
      if (checker.isArrayType(next) !== list) {
        return { problem: `"${name}" is ${list ? "not " : ""}a list` };
      }
      type = list ? checker.getTypeArguments(next as ts.TypeReference)[0]! : next;
    }
    return { type: checker.typeToString(type) };
  };

  return {
    /** `undefined` when the path resolves, list for list. */
    problem: (path: string) => {
      const found = resolve(path);
      return "problem" in found ? found.problem : undefined;
    },
    /** The TS type the path ends in, e.g. `number`, `string`, `VatCategory`. */
    typeOf: (path: string) => {
      const found = resolve(path);
      return "type" in found ? found.type : undefined;
    },
  };
}

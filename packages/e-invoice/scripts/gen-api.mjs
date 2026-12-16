// Writes api/invoice-fields.txt: every field of the public `Invoice` type, one line each - its path and
// its type. tests/model/api.test.ts holds the model to it: a field that disappears or changes type
// fails, because users' invoices are written against these fields. A NEW field is added by re-running:
//   node packages/e-invoice/scripts/gen-api.mjs
// and the diff of the file is the review: only added lines may appear.

import { writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const OUT = new URL("../api/invoice-fields.txt", import.meta.url);

/** Every leaf of `Invoice` in `file`: `path` (`[]` for a list) -> its type as text. */
export function invoiceFields(
  file = fileURLToPath(new URL("../src/model/invoice.ts", import.meta.url)),
) {
  const program = ts.createProgram([file], {
    strict: true,
    noEmit: true,
    allowImportingTsExtensions: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const invoice = source.statements.find(
    (n) => ts.isInterfaceDeclaration(n) && n.name.text === "Invoice",
  );
  const fields = new Map();

  const isRecord = (type) =>
    checker.getIndexInfosOfType(type).length > 0 ||
    /^(Partial<)?Record</.test(checker.typeToString(type));
  const leaf = (type) =>
    !(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) ||
    checker.isArrayType(type) ||
    checker.typeToString(type).startsWith("Uint8Array");

  const walk = (type, path, depth) => {
    type = checker.getNonNullableType(type);
    if (checker.isArrayType(type))
      return walk(checker.getTypeArguments(type)[0], `${path}[]`, depth);
    const parts = type.isUnion() ? type.types : [type];
    if (depth > 10 || parts.every(leaf)) return void fields.set(path, checker.typeToString(type));
    if (isRecord(type)) {
      // `vatExemptionReasons`: keyed by VAT category, one shape for every key.
      const value = checker.getPropertiesOfType(type)[0];
      if (value)
        walk(checker.getTypeOfSymbolAtLocation(value, source), `${path}.<category>`, depth + 1);
      return;
    }
    // Unions and intersections (an allowance is "by amount" OR "by percent"): every property any
    // side has, typed as the union of what the sides say.
    const names = new Set(parts.flatMap((p) => checker.getPropertiesOfType(p).map((s) => s.name)));
    for (const name of [...names].sort()) {
      const types = parts
        .map((p) => checker.getPropertyOfType(p, name))
        .filter(Boolean)
        .map((s) => checker.getTypeOfSymbolAtLocation(s, source));
      walk(
        types.length === 1 ? types[0] : checker.getUnionType(types),
        path ? `${path}.${name}` : name,
        depth + 1,
      );
    }
  };
  walk(checker.getTypeAtLocation(invoice), "", 0);
  return fields;
}

export const formatFields = (fields) =>
  [...fields]
    .map(([path, type]) => `${path}: ${type}`)
    .sort()
    .join("\n") + "\n";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(OUT, formatFields(invoiceFields()));
  console.log(`wrote ${fileURLToPath(OUT)}`);
}

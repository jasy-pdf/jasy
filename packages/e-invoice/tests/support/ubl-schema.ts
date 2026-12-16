import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** The vendored OASIS UBL 2.1 schema: each global element's type, and each type's children in order. */
const SCHEMA_DIRS = [
  join(import.meta.dirname, "..", "..", "schema", "ubl", "maindoc"),
  join(import.meta.dirname, "..", "..", "schema", "ubl", "common"),
];

export function readSchema(): { typeOf: Map<string, string>; orderOf: Map<string, string[]> } {
  const typeOf = new Map<string, string>();
  const orderOf = new Map<string, string[]>();
  const strip = (s: string) => s.replace(/^[a-z]+:/i, "");

  for (const dir of SCHEMA_DIRS) {
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith(".xsd"))
      .sort()) {
      const xsd = readFileSync(join(dir, file), "utf8");

      // UBL declares elements globally and REFERENCES them inside a type, unlike the CII schema.
      for (const m of xsd.matchAll(/<xsd?:element[^>]*\sname="(\w+)"[^>]*\stype="([\w:]+)"/g)) {
        if (!typeOf.has(m[1])) typeOf.set(m[1], strip(m[2]));
      }
      for (const m of xsd.matchAll(
        /<xsd?:complexType name="(\w+)">([\s\S]*?)<\/xsd?:complexType>/g,
      )) {
        const children = [...m[2].matchAll(/<xsd?:element[^>]*\sref="[\w]+:(\w+)"/g)].map(
          (e) => e[1],
        );
        if (children.length > 0) orderOf.set(m[1], children);
      }
    }
  }
  return { typeOf, orderOf };
}

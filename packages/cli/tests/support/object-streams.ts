// Rewrites a PDF the way most foreign producers store one: every object that is no stream packed,
// Flate-compressed, into an object stream, indexed by a cross-reference stream. jasy writes neither,
// so a check tested on jasy's own files alone never sees the shape it meets in the wild.
import { zlibSync } from "fflate";
import { PdfDocument } from "../../../../src/lib/edit/document.ts";
import type { PdfObject } from "../../../../src/lib/edit/objects.ts";
import { serialize } from "../../../../src/lib/edit/writer.ts";

/** The number the first of `extra` objects gets in `withObjectStreams`. */
export const nextObjectNumber = (pdf: Uint8Array) =>
  Math.max(...PdfDocument.load(pdf).objectNumbers()) + 1;

/**
 * `change` may replace an object (by number) before it is packed - a stream's content through `raw`;
 * `extra` objects are added, numbered from `nextObjectNumber(pdf)` on.
 */
export function withObjectStreams(
  pdf: Uint8Array,
  change: (num: number, object: PdfObject) => PdfObject = (_n, o) => o,
  extra: PdfObject[] = [],
): Uint8Array {
  const doc = PdfDocument.load(pdf);
  const latin1 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
  const parts: Uint8Array[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === "string" ? latin1(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };

  // Header and binary marker as the original has them.
  const firstTwo = Buffer.from(pdf.subarray(0, 32)).toString("latin1").split("\n").slice(0, 2);
  push(`${firstTwo.join("\n")}\n`);

  const first = nextObjectNumber(pdf);
  const numbers = [...doc.objectNumbers().sort((a, b) => a - b), ...extra.map((_, i) => first + i)];
  const packed: [number, string][] = [];
  const offsets = new Map<number, number>();
  for (const num of numbers) {
    const object = num >= first ? extra[num - first]! : change(num, doc.getObject(num)!);
    if (
      typeof object === "object" &&
      object !== null &&
      !Array.isArray(object) &&
      object.kind === "stream"
    ) {
      // The bytes as they sit in the file, still filtered: sliced by the (possibly indirect) /Length -
      // or the ones `change` put in `raw`.
      const size = doc.resolve(object.dict.map.get("Length")) as number;
      const data = object.raw.length ? object.raw : pdf.subarray(object.start, object.start + size);
      object.dict.map.set("Length", data.length);
      offsets.set(num, length);
      push(`${num} 0 obj\n${serialize(object.dict)}\nstream\n`);
      push(data);
      push("\nendstream\nendobj\n");
    } else {
      packed.push([num, serialize(object)]);
    }
  }

  // The object stream: "num offset" pairs, then the objects themselves.
  const stream = numbers[numbers.length - 1]! + 1;
  let body = "";
  const index: string[] = [];
  for (const [num, text] of packed) {
    index.push(`${num} ${body.length}`);
    body += `${text}\n`;
  }
  const head = `${index.join(" ")}\n`;
  const deflated = zlibSync(latin1(head + body));
  offsets.set(stream, length);
  push(
    `${stream} 0 obj\n<< /Type /ObjStm /N ${packed.length} /First ${head.length} /Filter /FlateDecode /Length ${deflated.length} >>\nstream\n`,
  );
  push(deflated);
  push("\nendstream\nendobj\n");

  // The cross-reference stream: type 1 = at an offset, type 2 = in an object stream (number, index).
  const xref = stream + 1;
  offsets.set(xref, length);
  const size = xref + 1;
  const rows = new Uint8Array(size * 7);
  const row = (num: number, type: number, a: number, b: number) => {
    const at = num * 7;
    rows[at] = type;
    for (let k = 0; k < 4; k++) rows[at + 1 + k] = (a >>> (8 * (3 - k))) & 0xff;
    rows[at + 5] = (b >> 8) & 0xff;
    rows[at + 6] = b & 0xff;
  };
  row(0, 0, 0, 65535);
  packed.forEach(([num], i) => row(num, 2, stream, i));
  for (const [num, offset] of offsets) row(num, 1, offset, 0);
  const table = zlibSync(rows);
  const trailer = [...doc.trailer.map]
    .filter(([key]) => ["Root", "Info", "ID"].includes(key))
    .map(([key, value]) => `/${key} ${serialize(value)}`)
    .join(" ");
  const start = length;
  push(
    `${xref} 0 obj\n<< /Type /XRef /Size ${size} /W [1 4 2] /Filter /FlateDecode /Length ${table.length} ${trailer} >>\nstream\n`,
  );
  push(table);
  push(`\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

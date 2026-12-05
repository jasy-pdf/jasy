import { describe, it, expect } from "vitest";
import {
  Anchor,
  Bookmark,
  Box,
  Canvas,
  Checkbox,
  Column,
  ColumnBreak,
  Divider,
  Document,
  Dropdown,
  Expanded,
  Flow,
  LayoutBuilder,
  Link,
  ListBox,
  Padding,
  Page,
  PageBreak,
  PageBuilder,
  Positioned,
  PushButton,
  Radio,
  Region,
  Rotated,
  RotatedBox,
  Row,
  SignatureField,
  SizedBox,
  Table,
  Text,
  TextField,
  VerticalDivider,
  keepTogether,
} from "../../../src/lib/api/index.ts";
import { elementName } from "../../../src/lib/common/diagnostics.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";
import { TextElement } from "../../../src/lib/elements/text-element.ts";
import { RuleElement } from "../../../src/lib/elements/rule-element.ts";
import { ChoiceElement } from "../../../src/lib/elements/forms/choice-element.ts";

// Messages name an element as the author wrote it. A minifying bundler renames classes, so the name
// cannot come from the class.

const t = () => Text("x");
const written: [string, PDFElement][] = [
  ["Anchor", Anchor({ name: "a" }, t())],
  ["Bookmark", Bookmark({ title: "b" }, t())],
  ["Box", Box([t()])],
  ["Canvas", Canvas(() => {})],
  ["Checkbox", Checkbox({ name: "c" })],
  ["Column", Column([t()])],
  ["ColumnBreak", ColumnBreak()],
  ["Divider", Divider()],
  ["Document", Document([Page([t()])])],
  ["Dropdown", Dropdown({ name: "d" }, ["a"])],
  ["Expanded", Expanded(t())],
  ["Flow", Flow({ template: () => Region() }, [t()])],
  ["KeepTogether", keepTogether([t()])],
  ["LayoutBuilder", LayoutBuilder(() => t())],
  ["Link", Link({ href: "https://jasy.dev" }, t())],
  ["ListBox", ListBox({ name: "l" }, ["a"])],
  ["Padding", Padding(4, t())],
  ["Page", Page([t()])],
  ["PageBreak", PageBreak()],
  ["PageBuilder", PageBuilder(() => t())],
  ["Positioned", Positioned({ top: 0 }, t())],
  ["PushButton", PushButton({ name: "p" })],
  ["Radio", Radio({ group: "g", value: "a" })],
  ["Region", Region()],
  ["Rotated", Rotated({ angle: 10 }, t())],
  ["RotatedBox", RotatedBox({ turns: 1 }, t())],
  ["Row", Row([t()])],
  ["SignatureField", SignatureField({ name: "s" })],
  ["SizedBox", SizedBox({ width: 10 }, t())],
  ["Table", Table({ columns: [100] }, [["a"]])],
  ["Table", Table({ columns: ["auto"] }, [["a"]])],
  ["Text", t()],
  ["TextField", TextField({ name: "t" })],
  ["VerticalDivider", VerticalDivider()],
];

describe("an element is named as the author wrote it", () => {
  it.each(written)("%s", (name, el) => {
    expect(elementName(el)).toBe(name);
  });

  it("still, when a minifier renamed every class", () => {
    const renamed = written.map(([, el]) => el.constructor);
    const original = renamed.map((c) => Object.getOwnPropertyDescriptor(c, "name")!);
    renamed.forEach((c) => Object.defineProperty(c, "name", { value: "a" }));
    try {
      for (const [name, el] of written) expect(elementName(el)).toBe(name);
    } finally {
      renamed.forEach((c, i) => Object.defineProperty(c, "name", original[i]!));
    }
  });

  it("a subclass of an element is not that element: it goes by its own class", () => {
    class Caption extends TextElement {}
    expect(elementName(new Caption({ content: "c", fontSize: 10 }))).toBe("Caption");
    class Note extends TextElement {
      static override readonly displayName = "Note";
    }
    expect(elementName(new Note({ content: "n", fontSize: 10 }))).toBe("Note");
    class Rule extends RuleElement {}
    expect(elementName(new Rule({}))).toBe("Rule");
    class Picker extends ChoiceElement {}
    expect(elementName(new Picker({ name: "p", options: [], combo: true }))).toBe("Picker");
  });
});

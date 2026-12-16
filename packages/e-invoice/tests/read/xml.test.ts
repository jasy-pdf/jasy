import { describe, it, expect } from "vitest";
import { attribute, child, children, parseXmlDocument } from "../../src/read/xml.ts";
import { XmlSyntaxError } from "../../src/read/errors.ts";

const RAM = "urn:ram";

describe("parseXmlDocument", () => {
  it("matches by namespace URI, whatever prefix the producer chose", () => {
    const a = parseXmlDocument(`<x:Root xmlns:x="urn:ram"><x:ID>1</x:ID></x:Root>`);
    const b = parseXmlDocument(`<Root xmlns="urn:ram"><ID>1</ID></Root>`);
    const c = parseXmlDocument(`<ram:Root xmlns:ram="urn:ram"><ram:ID>1</ram:ID></ram:Root>`);
    for (const root of [a, b, c]) {
      expect(root.ns).toBe(RAM);
      expect(child(root, RAM, "ID")?.text).toBe("1");
    }
  });

  it("scopes a namespace declaration to its element", () => {
    const root = parseXmlDocument(
      `<a:R xmlns:a="urn:1"><a:X xmlns:a="urn:2"><a:Y/></a:X><a:Z/></a:R>`,
    );
    expect(root.children[0]!.ns).toBe("urn:2");
    expect(root.children[0]!.children[0]!.ns).toBe("urn:2");
    expect(root.children[1]!.ns).toBe("urn:1");
  });

  it("gives unprefixed attributes no namespace, even under a default namespace", () => {
    const root = parseXmlDocument(`<R xmlns="urn:ram" currencyID="EUR" xmlns:p="urn:p" p:x="1"/>`);
    expect(attribute(root, "currencyID")).toBe("EUR");
    expect(attribute(root, "x", "urn:p")).toBe("1");
    expect(attribute(root, "x")).toBeUndefined();
  });

  it("resolves entities and reads CDATA, comments and PIs away", () => {
    const root = parseXmlDocument(
      `<?xml version="1.0" encoding="UTF-8"?>\n<!-- c --><R><N>A &amp; B &lt;&#x20AC;&#8364;&gt;<![CDATA[ <raw> & ]]><?pi x?><!-- n --></N></R>`,
    );
    expect(child(root, "", "N")?.text).toBe("A & B <€€> <raw> & ");
  });

  it("keeps text untrimmed and reports element positions", () => {
    const root = parseXmlDocument(`<R>\n  <N> x </N>\n</R>`);
    const n = children(root, "", "N")[0]!;
    expect(n.text).toBe(" x ");
    expect([n.line, n.column]).toEqual([2, 3]);
  });

  it("normalizes whitespace in attribute values", () => {
    expect(attribute(parseXmlDocument(`<R a="x\ty\nz"/>`), "a")).toBe("x y z");
  });

  it("skips a UTF-8 byte-order mark left in the text", () => {
    expect(parseXmlDocument(`﻿<R/>`).name).toBe("R");
  });

  it("normalizes line ends before anything else (XML 1.0, 2.11)", () => {
    expect(parseXmlDocument(`<R>a\r\nb\rc</R>`).text).toBe("a\nb\nc");
    expect(attribute(parseXmlDocument(`<R a="x\r\ny"/>`), "a")).toBe("x y");
    expect(() => parseXmlDocument(`<R>\r  <A>\r  </B>\r</R>`)).toThrow(/line 3, column 3/);
  });

  it("accepts every name XML allows, the astral planes and combining marks included", () => {
    for (const name of ["\u{10000}", "a\u{EFFFF}", "e\u0301", "_a-b.c\u00B7", "\u00C0x"]) {
      expect(parseXmlDocument(`<${name}/>`).name).toBe(name);
    }
  });

  it("refuses what XML forbids at a name's start", () => {
    for (const name of ["\u0301e", "-a", "1a", ".a", "\u{F0000}"]) {
      expect(() => parseXmlDocument(`<${name}/>`)).toThrow(XmlSyntaxError);
    }
  });

  it("accepts the xml prefix bound to its own namespace", () => {
    const xml = `<R xmlns:xml="http://www.w3.org/XML/1998/namespace" xml:lang="de"/>`;
    expect(parseXmlDocument(xml).attributes[0]).toMatchObject({ name: "lang", value: "de" });
  });

  it("reads a deeply nested document that is still sane", () => {
    const depth = 200;
    expect(parseXmlDocument("<A>".repeat(depth) + "</A>".repeat(depth)).name).toBe("A");
  });

  const malformed: [string, string, RegExp][] = [
    ["nesting deeper than any invoice", "<A>".repeat(100_000) + "</A>".repeat(100_000), /nested/],
    ["an inherited name as an entity", `<R>&constructor;</R>`, /unknown entity/],
    ["a control character in CDATA", `<R><![CDATA[a\u0000b]]></R>`, /control character/],
    [
      "another prefix for the xml namespace",
      `<R xmlns:p="http://www.w3.org/XML/1998/namespace"/>`,
      /reserved/,
    ],
    ["the xml prefix bound elsewhere", `<R xmlns:xml="urn:x"/>`, /reserved/],
    ["the xmlns prefix declared", `<R xmlns:xmlns="urn:x"/>`, /reserved/],
    ["the xmlns namespace bound", `<R xmlns:p="http://www.w3.org/2000/xmlns/"/>`, /reserved/],
    [
      "the xml namespace as default",
      `<R xmlns="http://www.w3.org/XML/1998/namespace"/>`,
      /reserved/,
    ],
    ["mismatched end tag", `<R><A></B></R>`, /does not match/],
    ["unclosed element", `<R><A>`, /never closed/],
    ["two roots", `<R/><S/>`, /after the root/],
    ["text after the root", `<R/>x`, /after the root/],
    ["undeclared prefix", `<p:R/>`, /not declared/],
    ["duplicate attribute", `<R a="1" a="2"/>`, /duplicate/],
    [
      "same attribute through two prefixes",
      `<R xmlns:p="u" xmlns:q="u" p:a="1" q:a="2"/>`,
      /twice/,
    ],
    ["unknown entity", `<R>&nbsp;</R>`, /unknown entity/],
    ["bare ampersand", `<R>A & B</R>`, /entity reference/],
    ["invalid character reference", `<R>&#0;</R>`, /character reference/],
    ["control character", `<R>\u0001</R>`, /control character/],
    ["'<' in an attribute", `<R a="<"/>`, /not allowed/],
    ["unquoted attribute", `<R a=1/>`, /quoted/],
    ["a DTD", `<!DOCTYPE R [<!ENTITY x "y">]><R>&x;</R>`, /DTD/],
    ["XML declaration not first", `<R><?xml version="1.0"?></R>`, /must come first/],
    ["no root", `<!-- only -->`, /no root/],
  ];
  for (const [what, xml, message] of malformed) {
    it(`refuses ${what}, with a position`, () => {
      let error: unknown;
      try {
        parseXmlDocument(xml);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(XmlSyntaxError);
      expect((error as XmlSyntaxError).message).toMatch(message);
      expect((error as XmlSyntaxError).line).toBeGreaterThan(0);
    });
  }

  it("names the line and column of the damage", () => {
    expect(() => parseXmlDocument(`<R>\n  <A>\n  </B>\n</R>`)).toThrow(/line 3, column 3/);
  });
});

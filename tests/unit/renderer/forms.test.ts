import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  Document,
  Page,
  Column,
  Text,
  TextField,
  Checkbox,
  RadioGroup,
  Dropdown,
  ListBox,
  PushButton,
  SignatureField,
  renderToBytes,
} from "../../../src/lib/api";
import { buildAstralTtf } from "../utils/ttf-fixture.ts";
import type { PDFElement } from "../../../src/lib/elements/pdf-element.ts";

// Interactive form fields (AcroForm). A field draws nothing in the content stream - it becomes a Widget
// annotation on the page (/Annots) + a field in the catalog /AcroForm, both from the shared FormFieldSpec.

const render = async (doc: Parameters<typeof renderToBytes>[0]) =>
  new TextDecoder("latin1").decode(await renderToBytes(doc, { compress: false }));

const count = (s: string, needle: string) => s.split(needle).length - 1;

describe("form fields (AcroForm)", () => {
  it("emits a catalog /AcroForm with the field, and a Widget annotation on the page", async () => {
    const pdf = await render(
      Document([Page({ margin: 56 }, [Column([TextField({ name: "email", border: "#888" })])])]),
    );
    expect(pdf).toContain("/AcroForm");
    expect(pdf).toContain("/Subtype /Widget");
    expect(pdf).toContain("/FT /Tx");
    expect(pdf).toContain("/T (email)");
    expect(pdf).toMatch(/\/Annots \[/); // the widget is referenced from the page
  });

  it("carries the initial value and variant flags", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            TextField({ name: "who", value: "Ada" }),
            TextField({ name: "bio", multiline: true }),
            TextField({ name: "pin", password: true, maxLength: 4 }),
          ]),
        ]),
      ]),
    );
    expect(pdf).toContain("/V (Ada)");
    expect(pdf).toContain("/Ff 4096"); // Multiline (bit 13)
    expect(pdf).toContain("/Ff 8192"); // Password (bit 14)
    expect(pdf).toContain("/MaxLen 4");
    expect(count(pdf, "/Subtype /Widget")).toBe(3);
  });

  it("bakes the value into an /AP by default, so no /NeedAppearances is needed", async () => {
    const pdf = await render(
      Document([Page({ margin: 56 }, [Column([TextField({ name: "x", value: "Ada" })])])]),
    );
    expect(pdf).toMatch(/\/AP << \/N \d+ 0 R >>/); // the field carries its own appearance
    expect(pdf).toContain("(Ada) Tj"); // and the value is really drawn in it
    expect(pdf).not.toContain("/NeedAppearances"); // nothing left for the viewer to draw
    expect(pdf).toContain("/DR << /Font << /Helv"); // /DA still names the font
  });

  it("`fieldAppearances: false` bakes nothing and hands every value back to the viewer", async () => {
    const doc = Document([
      Page({ margin: 56 }, [Column([TextField({ name: "x", value: "Ada" })])]),
    ]);
    const pdf = new TextDecoder("latin1").decode(
      await renderToBytes(doc, { compress: false, fieldAppearances: false }),
    );
    expect(pdf).toContain("/NeedAppearances true");
    expect(pdf).not.toContain("/Subtype /Form /BBox"); // no appearance XObjects at all
    expect(pdf).not.toContain("(Ada) Tj"); // the value is stored, never drawn by us
    expect(pdf).toContain("/V (Ada)");
  });

  it("a password field draws a mask, never the characters", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([TextField({ name: "pw", value: "hunter2", password: true })]),
        ]),
      ]),
    );
    // The value itself must be stored (that is what the field holds), but nothing draws it.
    expect(pdf).toContain("/V (hunter2)");
    expect(pdf).not.toContain("(hunter2) Tj");
    expect(pdf).toMatch(/\(\u2022{7}\) Tj/); // seven bullets: byte 0x95, which latin1/cp1252 decodes to U+2022
  });

  it("wraps a multiline value and shows a dropdown's LABEL, not its stored value", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            TextField({
              name: "m",
              multiline: true,
              height: 60,
              width: 200,
              value: "a value long enough that it has to wrap onto a second line inside the box",
            }),
            Dropdown({ name: "c", value: "de" }, [{ value: "de", label: "Germany" }]),
          ]),
        ]),
      ]),
    );
    expect(count(pdf, ") Tj")).toBeGreaterThan(2); // several wrapped lines + the dropdown
    expect(pdf).toContain("(Germany) Tj"); // the label is drawn
    expect(pdf).toContain("/V (de)"); // the value is stored
  });

  it("a form-less document has NO /AcroForm (off = byte-identical path)", async () => {
    const pdf = await render(Document([Page({ margin: 56 }, [Text("no form here")])]));
    expect(pdf).not.toContain("/AcroForm");
    expect(pdf).not.toContain("/Widget");
  });

  it("a checkbox is a /Btn with baked on/off appearance streams and the right state", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([Checkbox({ name: "agree", checked: true }), Checkbox({ name: "news" })]),
        ]),
      ]),
    );
    expect(pdf).toContain("/FT /Btn");
    expect(pdf).toMatch(/\/AP << \/N << \/Yes \d+ 0 R \/Off \d+ 0 R >> >>/);
    expect(pdf).toContain("/Subtype /Form /BBox"); // the appearance XObjects
    expect(pdf).toContain("/AS /Yes"); // the checked one
    expect(pdf).toContain("/AS /Off"); // the unchecked one
  });

  it("a checkbox-only document needs NO /NeedAppearances (its /AP is baked)", async () => {
    const pdf = await render(
      Document([Page({ margin: 56 }, [Column([Checkbox({ name: "x", checked: true })])])]),
    );
    expect(pdf).toContain("/AcroForm");
    expect(pdf).not.toContain("/NeedAppearances");
  });

  it("a custom on-value is used for /V, /AS and the /AP state key", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [Column([Checkbox({ name: "plan", checked: true, onValue: "Pro" })])]),
      ]),
    );
    expect(pdf).toContain("/V /Pro");
    expect(pdf).toContain("/AS /Pro");
    expect(pdf).toMatch(/\/AP << \/N << \/Pro \d+ 0 R \/Off \d+ 0 R/);
  });

  it("a RadioGroup is ONE mutually-exclusive field with a kid per option", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          RadioGroup({ name: "size", value: "m" }, [
            { value: "s", label: "Small" },
            { value: "m", label: "Medium" },
            { value: "l", label: "Large" },
          ]),
        ]),
      ]),
    );
    // One /Btn field with the Radio + NoToggleToOff flags, holding all three buttons as /Kids.
    expect(pdf).toContain("/FT /Btn /Ff 49152");
    expect(pdf).toContain("/T (size)");
    expect(pdf).toContain("/V /m"); // the selected option
    expect(pdf).toMatch(/\/Kids \[\d+ 0 R \d+ 0 R \d+ 0 R\]/);
    // Three kid widgets, each pointing at the parent field, only the selected one showing its dot.
    expect(count(pdf, "/Subtype /Widget")).toBe(3);
    expect(count(pdf, "/Widget /Parent ")).toBe(3); // each kid references the group field
    expect(pdf).toContain("/AS /m"); // selected shows
    expect(count(pdf, "/AS /Off")).toBe(2); // the other two are off
  });

  it("with no value selected, the radio field is /Off", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          RadioGroup({ name: "pick" }, [
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ]),
        ]),
      ]),
    );
    expect(pdf).toContain("/V /Off");
    expect(count(pdf, "/AS /Off")).toBe(2);
  });

  it("a Dropdown is a combo /Ch with an /Opt list and the selected /V", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            Dropdown({ name: "country", value: "de" }, [
              { value: "de", label: "Germany" },
              "France",
            ]),
          ]),
        ]),
      ]),
    );
    expect(pdf).toContain("/FT /Ch");
    expect(pdf).toContain("/Ff 131072"); // Combo flag
    expect(pdf).toContain("/Opt [[(de) (Germany)] [(France) (France)]]");
    expect(pdf).toContain("/V (de)");
    expect(pdf).toContain("/I [0]"); // Germany is option index 0
  });

  it("an editable Dropdown adds the Edit flag", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [Column([Dropdown({ name: "x", editable: true }, ["a", "b"])])]),
      ]),
    );
    expect(pdf).toContain("/Ff 393216"); // Combo | Edit
  });

  it("a multi-select ListBox carries an array /V and the selected /I indices", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            ListBox({ name: "top", multiSelect: true, values: ["b", "d"], height: 80 }, [
              "a",
              "b",
              "c",
              "d",
            ]),
          ]),
        ]),
      ]),
    );
    expect(pdf).toContain("/FT /Ch");
    expect(pdf).toContain("/Ff 2097152"); // MultiSelect
    expect(pdf).toContain("/V [(b) (d)]");
    expect(pdf).toContain("/I [1 3]");
  });

  it("a PushButton is a valueless /Btn with the Pushbutton flag and a baked caption", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [Column([PushButton({ name: "go", label: "Send", width: 100 })])]),
      ]),
    );
    expect(pdf).toContain("/FT /Btn");
    expect(pdf).toContain("/Ff 65536"); // Pushbutton
    expect(pdf).not.toContain("/V ("); // a push button holds no value
    expect(pdf).toContain("/MK << /CA (Send)"); // the caption a regenerating viewer falls back to
    expect(pdf).toMatch(/\/AP << \/N \d+ 0 R >>/); // one baked face, not an on/off state dict
    expect(pdf).toContain("(Send) Tj"); // the caption is really drawn in the appearance
    expect(pdf).toContain("/DA (/Helv"); // so a viewer that redraws it matches
  });

  it("maps the three button actions", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            PushButton({ name: "a", label: "Reset", action: "reset" }),
            PushButton({ name: "b", label: "Send", action: { submit: "https://x.test/f" } }),
            PushButton({ name: "c", label: "Docs", action: { open: "https://jasy.dev" } }),
          ]),
        ]),
      ]),
    );
    expect(pdf).toContain("/S /ResetForm");
    expect(pdf).toContain("/S /SubmitForm /F << /FS /URL /F (https://x.test/f) >>");
    expect(pdf).toContain("/S /URI /URI (https://jasy.dev)");
  });

  it("shares ONE Helvetica object across fields and button captions", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            TextField({ name: "t" }),
            PushButton({ name: "b", label: "Go" }),
            Dropdown({ name: "d" }, ["a"]),
          ]),
        ]),
      ]),
    );
    expect(count(pdf, "/BaseFont /Helvetica ")).toBe(1);
  });

  it("a SignatureField is an UNSIGNED /Sig placeholder and flags the catalog", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([SignatureField({ name: "approver", label: "Signature", width: 240 })]),
        ]),
      ]),
    );
    expect(pdf).toContain("/FT /Sig");
    expect(pdf).toContain("/T (approver)");
    expect(pdf).toContain("/SigFlags 3"); // SignaturesExist | AppendOnly
    expect(pdf).toMatch(/\/AP << \/N \d+ 0 R >>/); // the baked "sign here" face
    expect(pdf).toContain("(Signature) Tj"); // the hint is really drawn
    // Unsigned: the field carries no value - a signing tool fills that in later.
    expect(pdf).not.toMatch(/\/FT \/Sig[^>]*\/V/);
  });

  it("a document without a signature field has NO /SigFlags", async () => {
    const pdf = await render(
      Document([Page({ margin: 56 }, [Column([TextField({ name: "t" })])])]),
    );
    expect(pdf).toContain("/AcroForm");
    expect(pdf).not.toContain("/SigFlags");
  });

  it("a single-select ListBox accepts `values` as well as `value` (never drops the selection)", async () => {
    // `value` vs `values` is easy to confuse; silently discarding the user's selection is the worst
    // outcome, so a one-entry `values` on a single-select box selects that entry.
    const opts = [
      { value: "s", label: "Small" },
      { value: "m", label: "Medium" },
    ];
    const viaValues = await render(
      Document([
        Page({ margin: 56 }, [Column([ListBox({ name: "a", values: ["m"], height: 50 }, opts)])]),
      ]),
    );
    const viaValue = await render(
      Document([
        Page({ margin: 56 }, [Column([ListBox({ name: "b", value: "m", height: 50 }, opts)])]),
      ]),
    );
    expect(viaValues).toContain("/V (m)");
    expect(viaValues).toContain("/I [1]");
    expect(viaValue).toContain("/V (m)");
    // Multi-select still writes an array.
    const multi = await render(
      Document([
        Page({ margin: 56 }, [
          Column([ListBox({ name: "c", multiSelect: true, values: ["s", "m"], height: 50 }, opts)]),
        ]),
      ]),
    );
    expect(multi).toContain("/V [(s) (m)]");
    expect(multi).toContain("/I [0 1]");
  });

  it("marks a required field, and combines the flag with the field's own", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            TextField({ name: "a", required: true }),
            TextField({ name: "b", required: true, multiline: true, height: 40 }),
            Checkbox({ name: "c", required: true }),
          ]),
        ]),
      ]),
    );
    expect(pdf).toContain("/Ff 2"); // Required alone
    expect(pdf).toContain("/Ff 4098"); // Required | Multiline (2 | 4096)
  });

  it("controls printing and visibility through the annotation flags", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            TextField({ name: "normal" }),
            TextField({ name: "screen", print: false }),
            TextField({ name: "gone", hidden: true }),
          ]),
        ]),
      ]),
    );
    const widgetOf = (name: string) =>
      (pdf.match(/<< \/Type \/Annot \/Subtype \/Widget[^\n]*/g) ?? []).find((w) =>
        w.includes(`/T (${name})`),
      )!;
    expect(widgetOf("normal")).toContain("/F 4"); // printable, visible (the default)
    expect(widgetOf("screen")).toContain("/F 0"); // on screen only
    expect(widgetOf("gone")).toContain("/F 2"); // hidden everywhere
  });

  it("aligns a value, and the baked drawing agrees with /Q", async () => {
    // /Q tells a viewer how to align when IT redraws; our appearance must place the text the same way,
    // or the field jumps the moment someone clicks it.
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            TextField({ name: "l", value: "x", width: 300 }),
            TextField({ name: "c", value: "x", width: 300, align: "center" }),
            TextField({ name: "r", value: "x", width: 300, align: "right" }),
          ]),
        ]),
      ]),
    );
    expect(pdf).toContain("/Q 1"); // centre
    expect(pdf).toContain("/Q 2"); // right
    // Three drawn runs, left to right: the default near 0, then centre, then right.
    const xs = [...pdf.matchAll(/1 0 0 1 ([\d.]+) [\d.]+ Tm \(x\) Tj/g)].map((m) => Number(m[1]));
    expect(xs).toHaveLength(3);
    expect(xs[0]).toBeLessThan(10); // left
    expect(xs[1]).toBeGreaterThan(140); // centred in a 300pt box
    expect(xs[1]).toBeLessThan(160);
    expect(xs[2]).toBeGreaterThan(280); // hard right
  });

  it("passes the shared flags through to Dropdown and ListBox too", async () => {
    // These reach ChoiceElement through one mapper; forgetting them there made the props silently inert.
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([Dropdown({ name: "d", required: true, print: false }, ["a"])]),
        ]),
      ]),
    );
    expect(pdf).toContain("/Ff 131074"); // Combo (131072) | Required (2)
    expect(pdf).toContain("/F 0"); // screen only
  });

  it("escapes an export value that is not a bare PDF Name", async () => {
    // A Name may not hold spaces or delimiters; "Ja / Nein" must become #XX or the dictionary breaks.
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([Checkbox({ name: "c", checked: true, onValue: "Ja / Nein" })]),
        ]),
      ]),
    );
    expect(pdf).toContain("/Ja#20#2F#20Nein");
    expect(pdf).toContain("/V /Ja#20#2F#20Nein");
    expect(pdf).toContain("/AS /Ja#20#2F#20Nein");
    expect(pdf).not.toContain("/V /Ja / Nein"); // the unescaped form must not appear
  });

  it("only asks the viewer to draw values that we did not bake", async () => {
    const opts = { compress: false, fieldAppearances: false } as const;
    const boxes = new TextDecoder("latin1").decode(
      await renderToBytes(
        Document([Page({ margin: 56 }, [Column([Checkbox({ name: "c", checked: true })])])]),
        opts,
      ),
    );
    // A checkbox always carries a complete /AP, so nothing is deferred - even with baking off.
    expect(boxes).not.toContain("/NeedAppearances");
    const text = new TextDecoder("latin1").decode(
      await renderToBytes(
        Document([Page({ margin: 56 }, [Column([TextField({ name: "t", value: "x" })])])]),
        opts,
      ),
    );
    expect(text).toContain("/NeedAppearances true");
  });

  it("auto-sizes a button caption and a signature hint when fontSize is 0", async () => {
    const pdf = await render(
      Document([
        Page({ margin: 56 }, [
          Column([
            PushButton({ name: "b", label: "Auto", fontSize: 0, width: 120, height: 30 }),
            SignatureField({ name: "s", label: "Sign", fontSize: 0, height: 50 }),
          ]),
        ]),
      ]),
    );
    // `0 Tf` would draw an invisible caption; every baked run must use a real size.
    const sizes = [...pdf.matchAll(/\/Helv ([\d.]+) Tf/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(sizes.every((v) => v > 0)).toBe(true);
  });

  it("takes the group flags from EVERY radio button, not just the first", async () => {
    const options = [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ];
    const plain = await render(
      Document([Page({ margin: 56 }, [RadioGroup({ name: "g" }, options)])]),
    );
    const required = await render(
      Document([Page({ margin: 56 }, [RadioGroup({ name: "g", required: true }, options)])]),
    );
    expect(plain).toContain("/FT /Btn /Ff 49152"); // Radio | NoToggleToOff
    expect(required).toContain("/FT /Btn /Ff 49154"); // ... | Required
  });
});

// PDF/A and PDF/UA: every font that DRAWS must be embedded. A baked field appearance draws, so it uses
// the embedded font the field inherits; its /DA keeps naming Helvetica, what a viewer redraws with once
// someone types (a subset could not draw new characters).
describe("baked field appearances draw in the embedded font they inherit", () => {
  const font = new Uint8Array(readFileSync("tests/fixtures/fonts/dejavu-subset.ttf")); // "Waffel fjord VAV 0123"
  /** The dictionary of indirect object `num`. */
  const objectOf = (pdf: string, num: string) =>
    pdf.match(new RegExp(`(?:^|\\n)${num} 0 obj\\s*([\\s\\S]*?)endobj`))?.[1] ?? "";
  /** For every widget of field type `ft`: its /DA and the font resources of its normal appearance. */
  const widgets = (pdf: string, ft: string) =>
    [...pdf.matchAll(new RegExp(`<< /Type /Annot /Subtype /Widget /FT /${ft}[^\\n]*`, "g"))].map(
      (m) => ({
        da: m[0].match(/\/DA \(([^)]*)\)/)?.[1],
        fonts: objectOf(pdf, m[0].match(/\/AP << \/N (\d+) 0 R/)![1]!).match(
          /\/Font << ([^>]*)>>/,
        )?.[1],
      }),
    );
  const fields = () =>
    Column([
      Text("Waffel"),
      TextField({ name: "t", width: 120, height: 20, value: "Waffel 0123" }),
      Dropdown({ name: "d", width: 120, height: 20, value: "fjord" }, ["fjord", "VAV"]),
      PushButton({ name: "p", label: "Waffel", width: 80, height: 20 }),
      SignatureField({ name: "s", width: 120, height: 40, label: "VAV" }),
    ]);

  it("an embedded document font draws the value, the /DA stays Helvetica", async () => {
    const pdf = new TextDecoder("latin1").decode(
      await renderToBytes(Document({ font: "Body" }, [Page([fields()])]), {
        compress: false,
        fonts: { Body: font },
      }),
    );
    const all = ["Tx", "Ch", "Btn", "Sig"].flatMap((ft) => widgets(pdf, ft));
    expect(all).toHaveLength(4); // the test is not vacuous
    for (const w of all) {
      expect(w.fonts).toMatch(/^\/F\d+ \d+ 0 R $/);
      if (w.da !== undefined) expect(w.da).toMatch(/^\/Helv /);
    }
  });

  it("a document in standard fonts keeps Helvetica, exactly as before", async () => {
    const pdf = await render(Document([Page([fields()])]));
    const all = ["Tx", "Ch", "Btn", "Sig"].flatMap((ft) => widgets(pdf, ft));
    expect(all).toHaveLength(4);
    for (const w of all) expect(w.fonts).toMatch(/^\/Helv \d+ 0 R $/);
  });
});

// The baked value is drawn with the shaping it is measured with: a ligature font draws "ffi" as ONE
// glyph, so an unshaped draw would be wider than the width that placed it (measured != drawn). And a
// character the font lacks is removed and reported, as in `Text` - never drawn as .notdef (PDF/A).
describe("a standard-font field value: never a drawn '?'", () => {
  it("removes and reports what Helvetica cannot draw, as text does", async () => {
    const missing: string[] = [];
    const pdf = new TextDecoder("latin1").decode(
      await renderToBytes(
        Document([Page([TextField({ name: "t", width: 200, height: 20, value: "日本 Grüße" })])]),
        { compress: false, onMissingGlyphs: (c) => missing.push(...c) },
      ),
    );
    expect(missing).toEqual(["日", "本"]);
    expect(pdf).toMatch(/\( Gr.{1,2}e\) Tj/);
    expect(pdf).not.toMatch(/\?\?/);
  });
});

describe("an embedded-font field value: drawn as measured, never a .notdef", () => {
  // The committed fixture: its "ff" is a ligature, and it holds only the glyphs of "Waffel fjord VAV 0123".
  const fixture = new Uint8Array(readFileSync("tests/fixtures/fonts/dejavu-subset.ttf"));
  const hexOf = (pdf: string) => {
    const ap = pdf.match(/\/FT \/Tx[^\n]*\/AP << \/N (\d+) 0 R/)![1]!;
    const stream = pdf.match(
      new RegExp(`(?:^|\\n)${ap} 0 obj[\\s\\S]*?stream\\n([\\s\\S]*?)\\nendstream`),
    )![1]!;
    return stream.match(/<([0-9A-F]+)> Tj/)![1]!;
  };

  it("draws the shaped glyphs - a ligature is one glyph", async () => {
    const pdf = new TextDecoder("latin1").decode(
      await renderToBytes(
        Document({ font: "Fixture" }, [
          Page([TextField({ name: "t", width: 200, height: 20, value: "Waffel" })]),
        ]),
        { compress: false, fonts: { Fixture: fixture } },
      ),
    );
    expect(hexOf(pdf).length / 4).toBeLessThan("Waffel".length);
  });

  it("removes and reports a character the font cannot draw", async () => {
    const missing: string[] = [];
    const pdf = new TextDecoder("latin1").decode(
      await renderToBytes(
        Document({ font: "Fixture" }, [
          Page([TextField({ name: "t", width: 200, height: 20, value: "VAV 漢" })]),
        ]),
        {
          compress: false,
          fonts: { Fixture: fixture },
          onMissingGlyphs: (c) => missing.push(...c),
        },
      ),
    );
    expect(missing).toEqual(["漢"]);
    const glyphIds = hexOf(pdf).match(/.{4}/g)!;
    expect(glyphIds).not.toContain("0000"); // no .notdef among the drawn glyphs
  });

  it("drops an emoji too - a field has no emoji source, only its own font", async () => {
    const missing: string[] = [];
    const pdf = new TextDecoder("latin1").decode(
      await renderToBytes(
        Document({ font: "Fixture", emoji: { url: "https://stub.test/", format: "png" } }, [
          Page([TextField({ name: "t", width: 200, height: 20, value: "VAV \u{1F605}" })]),
        ]),
        {
          compress: false,
          fonts: { Fixture: fixture },
          onMissingGlyphs: (c) => missing.push(...c),
        },
      ),
    );
    expect(missing).toEqual(["\u{1F605}"]);
    expect(hexOf(pdf).match(/.{4}/g)!).not.toContain("0000");
  });
});

describe("a field names the embedded font it draws in, when it must or is asked to", () => {
  // One CJK glyph: what Helvetica cannot draw. The DejaVu subset: Latin only.
  const cjk = new Uint8Array(buildAstralTtf(0x65e5));
  const latin = new Uint8Array(readFileSync("tests/fixtures/fonts/dejavu-subset.ttf"));
  const pdf = async (field: PDFElement, fonts: Record<string, Uint8Array>, fieldFont?: boolean) =>
    new TextDecoder("latin1").decode(
      await renderToBytes(Document({ font: Object.keys(fonts)[0] }, [Page([field])]), {
        compress: false,
        fonts,
        fieldFont,
      }),
    );
  const daFont = (s: string) => /\/DA \(\/(\S+) [\d.]+ Tf/.exec(s)?.[1];
  const drFonts = (s: string) => /\/DR << \/Font << ([^>]*) >>/.exec(s)?.[1] ?? "";
  const baseFont = (s: string) => /\/Subtype \/Type0 \/BaseFont \/(\S+)/.exec(s)?.[1];

  it("must: a value Helvetica cannot draw - /DA and /DR name the font, embedded whole", async () => {
    const s = await pdf(TextField({ name: "t", width: 100, height: 20, value: "日" }), {
      Cjk: cjk,
    });
    const res = daFont(s)!;
    expect(res).toMatch(/^F\d+$/);
    expect(drFonts(s)).toMatch(new RegExp(`/${res} \\d+ 0 R`));
    expect(baseFont(s)).not.toContain("+"); // no subset tag
    expect(s).toMatch(new RegExp(`/Length1 ${cjk.length}\\b`));
  });

  it("need not: a Latin value keeps Helvetica in /DA and a subset", async () => {
    const s = await pdf(TextField({ name: "t", width: 100, height: 20, value: "VAV" }), {
      Latin: latin,
    });
    expect(daFont(s)).toBe("Helv");
    expect(baseFont(s)).toMatch(/^[A-Z]{6}\+/);
  });

  it("need not when the font lacks those characters too: nothing to gain, it stays a subset", async () => {
    const s = await pdf(TextField({ name: "t", width: 100, height: 20, value: "日本 VAV" }), {
      Latin: latin,
    });
    expect(daFont(s)).toBe("Helv");
    expect(baseFont(s)).toMatch(/^[A-Z]{6}\+/);
  });

  it("asked to (fieldFont): the font even for a Latin value", async () => {
    const s = await pdf(
      TextField({ name: "t", width: 100, height: 20, value: "VAV" }),
      { Latin: latin },
      true,
    );
    expect(daFont(s)).toMatch(/^F\d+$/);
    expect(baseFont(s)).not.toContain("+");
  });

  it("must too when Helvetica would only REPLACE a character (U+2011 drawn as -)", async () => {
    const s = await pdf(TextField({ name: "t", width: 100, height: 20, value: "\u2011" }), {
      Dash: new Uint8Array(buildAstralTtf(0x2011)),
    });
    expect(daFont(s)).toMatch(/^F\d+$/);
  });

  it("never draws a .notdef for a space the font lacks - leaves it out and reports it", async () => {
    const missing: string[] = [];
    const bytes = await renderToBytes(
      Document({ font: "Cjk" }, [
        Page([TextField({ name: "t", width: 100, height: 20, value: "日 日" })]),
      ]),
      { compress: false, fonts: { Cjk: cjk }, onMissingGlyphs: (c) => missing.push(...c) },
    );
    expect(missing).toEqual([" "]);
    expect(new TextDecoder("latin1").decode(bytes)).toMatch(/<00010001> Tj/);
  });

  it("a choice field by its labels, a push button by its caption", async () => {
    const choice = await pdf(
      Dropdown({ name: "c", width: 100, height: 20 }, [{ value: "a", label: "日" }]),
      { Cjk: cjk },
    );
    expect(daFont(choice)).toMatch(/^F\d+$/);
    const button = await pdf(PushButton({ name: "b", label: "日", width: 60, height: 20 }), {
      Cjk: cjk,
    });
    expect(daFont(button)).toMatch(/^F\d+$/);
  });
});

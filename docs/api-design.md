# JasyPDF — the intuitive API layer

> Status: **DESIGN LOCKED (2026-06-11).** Decisions in §7 are made. Build order: foundation
> first (§8), then the API layer in one clean pass (§9). We do it once — don't touch it three times.

## 1. Principle

Two layers, the lower one already exists:

```
api/      Factory functions — what you write. Declarative, no `new`, CSS/Flutter-familiar.
            │ build a tree of …
elements/ The engine classes (TextElement, ContainerElement, …). Stay as the internal AST.
```

- Every factory is a PascalCase **function** returning an engine element (`Text(...)` → `TextElement`).
- The engine/class API stays public for power users; the factories are sugar, never a wall.
- One import surface: `import { Document, Page, Column, Row, Box, Text, ... } from "@jasy/pdf"`.

Litmus test — must read as cleanly as this:

```ts
Document([
  Page({ size: "A4", margin: 56 }, [
    Column({ gap: 12 }, [
      Text("JasyPDF", { size: 32, bold: true, color: "#1450aa" }),
      Divider(),
      Paragraph(lorem, { font: "Times-Roman" }),
      Box({ border: "steelblue", bg: "#1450aa22", padding: 10, radius: 6 }, [Text("Notiz")]),
      Row({ gap: 8, align: "center" }, [Text("links"), Spacer(), Text("rechts")]),
      Spacer(),
      Text("Footer", { size: 8, align: "center", color: rgb(130, 137, 150) }),
    ]),
  ]),
]);
```

---

## 2. Colors — `ColorInput` (everything goes, but unambiguous)

The format picks the convention, so there's never a guess:

| Input form               | Example                                           | Meaning                        |
| ------------------------ | ------------------------------------------------- | ------------------------------ |
| named (**full CSS set**) | `"steelblue"`, `"rebeccapurple"`, `"transparent"` | the ~148 CSS color names       |
| string hex 6 / 3         | `"#1450aa"` / `"#14a"`                            | CSS RGB                        |
| string hex 8 / 4         | `"#1450aacc"` / `"#14ac"`                         | CSS **RGBA** (alpha LAST)      |
| number                   | `0xff1450aa`                                      | Flutter **ARGB** (alpha FIRST) |
| `rgb(r,g,b)`             | `rgb(20,90,170)`                                  | channels 0–255                 |
| `rgba(r,g,b,a)`          | `rgba(20,90,170,0.8)`                             | a = 0–1                        |
| `Color` instance         | `new Color(20,90,170)`                            | engine layer, still valid      |

`type ColorInput = string | number | Color;` — `rgb()`/`rgba()` return a `Color`. A parser
`toColor(input): Color` normalizes everything; `Color` gains an optional `alpha` (0–1).

**Alpha ⇒ real transparency** → backend `ExtGState` (`/ca` fill, `/CA` stroke). Foundation item (§8).

---

## 3. Units & spacing — `Insets`

Units are PDF points (pt). Padding / margin accept:

```ts
type SizeInput = number | `${number}%`;

type Insets =
  | SizeInput // all sides
  | { x?: SizeInput; y?: SizeInput } // horizontal / vertical
  | { top?: SizeInput; right?: SizeInput; bottom?: SizeInput; left?: SizeInput } // per side
  | [SizeInput, SizeInput, SizeInput, SizeInput]; // [top, right, bottom, left] (engine order)
```

`toEdges(i)` normalizes to the engine's `[t,r,b,l]`, leaving a percentage unresolved; `resolveEdges`
(`layout/insets.ts`) turns it into points once the box is known. `gap` is a single number (space
_between_ children of a Column/Row).

> **A percentage inset resolves against the WIDTH - on all four sides, top and bottom included.**
> That is the CSS rule, and Yoga's, so react-pdf behaves the same. It reads as wrong the first time and
> is what makes `padding-bottom: 56.25%` a 16:9 box on the web. A percentage needs a bounded width; in
> an unbounded region it resolves to 0, the same no-op a percentage SIZE gives there.

---

## 4. Component catalog

### Structure

| Factory                                           | Purpose           | Key options                                                     | Maps to                         |
| ------------------------------------------------- | ----------------- | --------------------------------------------------------------- | ------------------------------- |
| `Document(children)` / `Document(opts, children)` | root              | `meta` (title/author)                                           | `PDFDocumentElement`            |
| `Page(opts, children)`                            | one page template | `size`, `orientation`, `margin: Insets`, **`header`, `footer`** | `PageElement` (+ auto `Column`) |

### Layout

| Factory                                | Purpose              | Key options                                                     | Maps to                                |
| -------------------------------------- | -------------------- | --------------------------------------------------------------- | -------------------------------------- |
| `Column(opts, children)`               | vertical stack       | `gap`, `justify`, `align`, sizing†                              | `ContainerElement`                     |
| `Row(opts, children)`                  | **horizontal** stack | `gap`, `justify`, `align`, sizing†                              | **new `RowElement`**                   |
| `Box(opts, children)`                  | bordered/filled box  | `border`, `borderWidth`, `bg`, `padding`, **`radius`**, sizing† | `RectangleElement` (+ inner `Padding`) |
| `Padding(padding, child)`              | inset                | `Insets`: all sides · `{x,y}` · per side · tuple                | `PaddingElement`                       |
| `Spacer(flex?)`                        | flexible gap         | `flex`                                                          | `ExpandedElement` (empty child)        |
| `Expanded(opts, child)`                | child fills leftover | `flex`                                                          | `ExpandedElement`                      |
| `Center(child)` / `Align(opts, child)` | alignment wrapper    | `align`                                                         | Column/Row align                       |
| `SizedBox(opts, child?)`               | fixed size / strut   | `width`, `height`                                               | not built: `Box({ width, height })`    |

† **The sizing set**, shared by `Box` · `Column` · `Row` · `Image` and resolved in ONE place
(`resolveSize`, `layout/box-constraints.ts`):

| Option                                              | Meaning                                                       |
| --------------------------------------------------- | ------------------------------------------------------------- |
| `width` / `height`                                  | points or `"50%"` of the offered box                          |
| `minWidth` / `maxWidth` / `minHeight` / `maxHeight` | bounds, also points or a percentage                           |
| `aspectRatio`                                       | width ÷ height; fills in whichever axis is left open          |
| `alignSelf`                                         | this child's cross-axis alignment, overriding the container's |

**The order is the contract, and it follows CSS:** relative sizing → `aspectRatio` fills the open axis
→ `min`/`max` clamp. So an explicit bound beats the ratio, exactly as `min-height` beats `aspect-ratio`
in a browser. With NEITHER axis pinned a ratio takes the offered width and derives the height (CSS block
behaviour).

Two consequences worth knowing, both pinned by tests:

- `min`/`max` come back as **narrowed constraints**, not just a clamped number, because an axis with no
  explicit size still has to obey them - `maxWidth` alone means "fill, but no wider than this".
- The **fill-versus-shrink-wrap decision** still comes from the constraints the element was HANDED. A
  `max-width` caps a box; it never makes one grow.
- A percentage resolves against the **offered** box and is clamped afterwards: `width: "50%"` with
  `maxWidth: 100` in a 400pt region is 200 capped to 100 - not 50% of 100.

`radius` takes a single number, `{ topLeft, topRight, bottomRight, bottomLeft }`, or the CSS tuple
`[tl, tr, br, bl]`. Two radii sharing an edge are scaled down TOGETHER when they would overlap, so the
outline can never fold back on itself; `overflow: "hidden"` clips to the same four corners.

`bg` takes a color **or a gradient** - `linearGradient(...)` / `radialGradient(...)` from
`api/gradient.ts`. Gradients are written box-relative (an angle and stops, CSS convention: 0 points up,
clockwise) and resolved against the box by the renderer.

### Content

| Factory                            | Purpose                              | Key options                                                                                         | Maps to                   |
| ---------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------- |
| `Text(content, opts)`              | `content` = string OR `Span[]`       | `size`, `font`, `bold`, `italic`, `color`, `align`, `orphans`, `widows`‡, `breakWord`, `hyphenate`§ | `TextElement`             |
| `span(text, opts)`                 | inline run for mixed `Text`          | `size`, `font`, `bold`, `italic`, `color`                                                           | `TextSegment`             |
| `Paragraph(content, opts)`         | `Text` with body defaults            | as `Text` (the same `TextOptions`, forwarded verbatim)                                              | `TextElement`             |
| `DefaultTextStyle(opts, children)` | cascaded text defaults for a subtree | `size`, `font`, `bold`, `italic`, `color`, `align`, `lineHeight`, `breakWord`, `hyphenate`§         | `DefaultTextStyleElement` |
| `Image(src, opts)`                 | image; an SVG source routes to `Svg` | `fit`, **`radius`**, sizing†                                                                        | `ImageElement`            |
| `Svg(source, opts)`                | vector drawing from SVG¶             | sizing†, `alt`                                                                                      | `SvgElement`              |
| `Canvas(opts?, paint)`             | a box you draw into yourself‖        | sizing†, `alt`                                                                                      | `CanvasElement`           |
| `Divider(opts?)`                   | horizontal rule                      | `color`, `thickness`, `margin`                                                                      | `LineElement`             |
| `Line(opts)`                       | explicit line                        | `from`, `to`, `color`, `thickness`                                                                  | `LineElement`             |

§ **A word that does not fit** - `breakWord` and `hyphenate`, both off by default. See 6c. They are
read per `Text`, not per `span`, which is why `span` does not list them.

‖ **Canvas** - see 6e. The escape hatch for what no component covers; it is a block IN the layout,
not a way around it.

¶ **SVG** - see 6d. `Image` recognises an SVG source itself, so `Image("logo.svg")` keeps a logo a
VECTOR instead of turning it into a bitmap.

‡ **Page-break behaviour of a paragraph.**

```ts
Text(content, { orphans?: number; widows?: number })
Paragraph(content, { orphans?: number; widows?: number }) // Paragraph forwards TextOptions verbatim
```

Each is a **whole number of LINES, at least 1** - anything else (a fraction, 0, a negative) is refused
by name, because both end up as a slice index and a bad one would be truncated silently somewhere
downstream. `1` is the documented way to switch that end off. Both default to **2**, the CSS initial
value. (Browser support is uneven - Chrome honours them in paged media, Firefox has never implemented
them - which is exactly why a PDF engine has to do it itself.)

An orphan is the first line left alone at the foot of a page; a widow is the last line pushed alone to
the top of the next. Splitting at line boxes prevents neither, so the fragmenter's split index is
corrected: too few lines would stay, or too few would carry over, and the paragraph moves whole instead.

> **They do NOT inherit**, unlike in CSS. `Document(...)` and `DefaultTextStyle(...)` cascade the text
> STYLE properties (see the note below); a break rule is set per paragraph. Worth knowing if you come
> from CSS, where `orphans` is an inherited property.

An `Image` with an explicit `aspectRatio` uses it INSTEAD of the image's own; with one axis pinned and
no ratio given, the image's intrinsic ratio still fills in the other. Either way the box was derived
rather than given, so `fit` defaults to `fill`.

> **Text styles inherit** (CSS / Flutter style): `Document(opts, …)` sets document-wide text defaults
> and `DefaultTextStyle(opts, …)` a subtree's; a `Text` resolves each property
> `explicit > inherited > built-in default`. Only text properties cascade — never box / layout.

### After the core API

| `Grid` / `Table` | rows × cols, auto + fixed widths | `columns: ("auto" \| "minmax(40, auto)" \| number \| "1fr")[]`, `gap` | built on `Row`/`Column` |

---

## 5. Alignment model (Flutter-style) — FULL in v1

Column: main axis vertical, cross axis horizontal. Row: swapped.

- `justify`: `start` (default) · `center` · `end` · `between` · `around` — distribute along the axis.
- `align`: `start` (default) · `center` · `end` · `stretch` — position across the axis.
- `Text.align` (left/center/right) is text-internal, independent of `align`.

Shipping the full model in v1 (foundation work) so we never re-touch alignment.

---

## 6. How the engine is reused (thin sugar)

`Column` → `ContainerElement` · `Row` → new `RowElement` · `Box` → `RectangleElement` + inner
`Padding` (shrink-wraps already) · `Spacer`/`Expanded` → `ExpandedElement` · `Divider`/`Line` →
`LineElement` (hides the `xEnd:0` trick) · `Text`/`span` → `TextElement`/`TextSegment` · `Image` →
`ImageElement(new CustomLocalImage(src))` · `Page` auto-wraps children in a `Column`.

---

## 6b. Added since the lock (all additive, none reopen a locked decision)

| When               | What                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 2026-06-21         | absolute positioning (`relative` / `Positioned`), `overflow`, font management (`addFont`)                                |
| 2026-06-24         | inheritable text styles, custom page formats (`mm()`), `onOverflow`                                                      |
| 2026-07-05         | relative sizing (`width`/`height` as `"50%"`)                                                                            |
| 2026-07-08 → 07-11 | `Rotated` / `RotatedBox`, navigation, page numbers, `letterSpacing`, text decoration, page-break control                 |
| 2026-07            | AcroForm fields; `@jasy/pdf/edit` for reading and filling an existing form                                               |
| 2026-08-01         | the sizing set (`aspectRatio`, `min`/`max`), `%` insets, `alignSelf`, per-corner `radius`, gradients, `orphans`/`widows` |
| 2026-08-30         | hard line breaks (`\n`), `breakWord`, `hyphenate`                                                                        |

The component set HAS grown - `Positioned`, `Rotated`, `RotatedBox`, `Link`, `Anchor`, `Bookmark`,
`PageBuilder`, `PageBreak`, `keepTogether`, the seven form fields and the gradient constructors are all
new factories beside the original ones. What is unchanged is what the lock was actually protecting: the
**shape** of the API (a factory taking one options object plus children), the alignment model below, and
the meaning of every option that was already there. Nothing in the list above reopened a decision - it
added next to one.

## 6c. Text that does not fit — `breakWord` and `hyphenate` (2026-08-30)

A `\n` in a string is a **hard line break**, in a plain `Text` and inside a `span`. It breaks even where
there is room, because it is an instruction and not wrapping. `\r\n`, a lone `\r` and U+2028/U+2029 fold
into it; a tab becomes a space. (CSS would collapse `\n` to a space; a text COMPONENT breaks on it, as
Flutter's `Text` and react-pdf do.)

A word that does not fit stays whole by default and moves to the next line; a word **wider than its box**
overflows, exactly as in CSS. Two layers break words, stacked the way CSS stacks them, and **both are off
by default**.

```ts
// The floor: split where the box ends, no hyphen. This is what an e-mail address, an IBAN or an
// invoice number needs - they have no valid hyphenation point anywhere.
Text(customer.email, { breakWord: true });
```

```ts
// Hyphenation as CSS `hyphens: auto`: a word that does not fit at a line's end breaks at its last
// point that still fits, with a hyphen drawn. Bring your own patterns:
import { hyphenateSync } from "hyphen/de";

const german = (word: string) => hyphenateSync(word).split("\u00AD");

Text(bodyCopy, { hyphenate: german }); // or on Document / DefaultTextStyle, it inherits
```

That adapter is the whole integration - `hyphen` (ISC, no dependencies) returns the word with soft
hyphens and we split on them. It is executed by `tests/unit/text/hyphenation-integration.test.ts`, so it
cannot quietly stop working.

**Why no patterns ship with jasy.** German alone is 732 KB, which is against the character of a library
that sells on "no headless browser, no JVM". And hyphenating without being told the language is worse
than not hyphenating: react-pdf does it with the patterns it bundles, which means German split by
English rules. The default is a position, not a gap - _we do not hyphenate until you name the language._

The points come from the whole word, across spans too (`span("Rech") + span("nung")` is one word), and a
point is allowed by the span of the character before it, the hyphen drawn in that span's style - Chrome's
rules. With both set, hyphenation is tried first and `breakWord` catches what it cannot split.

## 6d. SVG — `Svg()` and `Image("logo.svg")` (2026-09-04)

```ts
Svg(markup); // drawn at its intrinsic size (width/height, else the viewBox)
Svg(source, { width: 120 }); // one axis pinned, the other follows the viewBox
Image("logo.svg", { width: 120 }); // the same thing - Image recognises SVG by itself
```

`source` is markup, a file path (Node) or the file's bytes. It is read and parsed **at construction**,
so a broken file fails on the line that named it rather than inside a later render - the bargain
`addFont` already makes. Sizing is the `Image` contract; `viewBox` and `preserveAspectRatio` are only
inputs to it, and the drawing is scaled uniformly and centred (SVG's own default).

**SVG is a document format, not a graphics format** - it carries CSS, text layout, filters, masks and
animation. Filters and masks are PIXEL operations, so no vector backend can express them: anything
that renders SVG _completely_ owns a rasterizer, which is why every PDF library ships a subset. Ours:

| resolved                                                                                    | named error, never a silent skip                  |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `path` (incl. arcs, shorthands), `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon` | `<text>` / `<tspan>` - convert to outlines        |
| `g`, `defs`, `use`-free nesting, `viewBox`, all `transform` functions                       | `<use>`, `<symbol>`                               |
| presentation attributes, `style=""`, and `<style>` blocks with flat selectors               | a combinator, pseudo-class or `!important` in CSS |
| `fill`, `stroke` (+ width, cap, join, miter, dasharray), `fill-rule`, opacity               | `filter`, `<mask>` - pixel operations             |
| `<clipPath>` (`userSpaceOnUse`, `clip-rule`, a child's own transform)                       | `clipPathUnits="objectBoundingBox"`               |
| `<linearGradient>` / `<radialGradient>`, `href` chains, both unit systems, `stop-opacity`   | a gradient on a STROKE                            |

**The edge of the subset is a named error with a fix, never a silent skip.** Two reasons, and the
second is the one that matters: a dropped element leaves a logo that renders and is quietly wrong,
and supporting something later turns an error into a picture - which can never break a document that
already worked. Going the other way would change existing output.

**Measured against 10,819 real SVG files** from a working machine: 96.4% render. Correctness is
checked against headless Chrome, not against our own reasoning - which is how the viewport clip, the
`<svg fill="none">` inheritance and `svg-parser`'s id corruption were all found.

---

## 6e. Canvas - the imperative escape hatch (2026-09-05)

```ts
Canvas({ width: 300, height: 46 }, (c, { width, height }) => {
  c.move(0, height)
    .line(20, 12)
    .line(60, 22)
    .line(width, 4)
    .stroke("#1450aa", { width: 1.5, cap: "round" });

  c.circle(width - 4, 4, 2.5).fill(linearGradient({ angle: 180, stops: ["#1450aa", "#7aa5e8"] }));
});
```

The surface is react-pdf's painter, feature for feature: `move line curve quad close rect circle
ellipse polygon path fill stroke fillAndStroke group clipped`. Three things are deliberately
different, and they are the whole argument for having our own:

1. **Typed to the value.** `cap: "round"` autocompletes and a wrong one is a compile error.
   react-pdf's callback receives `painter: any` - no help on the one thing you use.
2. **No hidden state.** No `lineWidth(2)` that a later `stroke()` happens to pick up, and no
   `save()`/`restore()` pair to forget: a transform or a clip is a SCOPE that closes itself
   (`group({ rotate }, c => …)`, `clipped(build, draw)`).
3. **One coordinate system.** Top-left, y down, points - the same as every element and the same as
   SVG. `0,0` is the canvas box's own corner.

With no size it FILLS the box it is offered (there is no intrinsic size to derive), and the callback
is handed that resolved size, so a drawing written against `size.width` works at any width. It is
clipped to its own box, tags as a `Figure` with `alt`, and paginates as one unbreakable block.

**It is a block IN the layout, never a way around it.** Text belongs in `Text` - a canvas has no line
breaking, no pagination inside it, and no structure tree of its own. That line is what keeps a
document that uses one still reflow-able and still accessible.

`Canvas` and `Svg` are the two producers of the same vector layer, so anything one can draw the other
can. What is beyond both but still expressible in PDF - text render modes, blend modes, tiling
patterns, CMYK and spot colors, masks (SVG `<mask>`), optional-content layers - is listed in `todo.md` under
Roadmap to 1.1, each one independently shippable.

---

## 6f. Flow - content through regions (2026-10-18, experimental)

```ts
Flow(
  { template: ({ index }) => Row({ gap: 12 }, [Expanded(Region()), Expanded(Region())]) },
  content,
);
SplitView({ columns: 2, gap: 12 }, content); // newspaper columns: a Flow with a ready template
// gap = both; rowGap between the content's elements, colGap between the columns (as Table's)
// balance: the last page's Regions about equally full - SplitView default true, Flow default false
ColumnBreak(); // continue in the next Region
```

`content` is any elements - text, images, tables. The `template` is an ordinary layout; each `Region`
in it is a place the content flows through, in tree order (the tagged reading order follows it). Fill
is the newspaper's: region 1 full, then region 2. On the last page `balance` spreads the content so
the Regions come out about equally full - the default for `SplitView`, as for CSS columns
(`column-fill: balance`, which in print balances the last fragment only); a Flow with its own template
fills in turn unless asked, since only the author knows which Regions belong level.

**One rule, the fragment protocol.** A Flow handed `fragment(maxHeight, width)` lays out its template
at that size, then fragments the content into each Region in turn. What is left becomes a new Flow
that the next region of the document (the next page) fills with a fresh template. So a Flow in a
padded Box, in `keepTogether`, or in another Flow's Region needs no rule of its own, and every Region
boundary is a real break boundary: orphans/widows, `keepTogether`, a table's repeated header and
`structId` all hold there. The template gets `{ index, pageNumber }` - `index` counts THIS Flow's
pages, so a Flow that starts mid-page has its first page there. No `pageCount`: the template decides
the pagination it would read. Wrapped (`Box`, `Padding`, `Expanded`, `keepTogether`) it paginates the
same; `keepTogether` asks whether it ENDS on this page, else moves it whole, else splits it.

**Sizes come from the template, never from the content.** A Region is sized by the layout around it
(`Expanded`, `width`, `height`, `%`) and fills what it is offered, so a stack holding Regions takes
the room it is given, as one holding a `Spacer` does: `Column([title, Row([Region(), Region()])])` and
`Box({ border, padding }, [Row(...)])` need no `Expanded`. A `%` Region is a share of the Flow. On the
Flow's last page the height is the smallest at which every Region still holds what it was given -
searched by laying the template out, so rules, borders, `%` and stacked Regions shrink with it. A
height the author gave stays (`Region({ height: 200 })`, or a Region in a fixed-height Box). Balanced,
the height is the smallest at which the content, poured again, still ends here; each candidate is a
real pour, silent, with a Region as tall as on a full page for what does not fit - so a `keepTogether`
waits instead of splitting, and a candidate that has to clip a block it cannot break is too low.

**Breaks.** `ColumnBreak` moves to the next Region (from the last one, the next page's first),
always of the innermost Flow; several skip several. `PageBreak` always means a physical page. A
`ColumnBreak` outside a Flow is ignored with a warning, as a `PageBreak` in a Row is.

**Named errors, never a loop or a silent nothing:** a template without a Region; a Region outside a
template or inside the content; one Region handed to two pages (a template must build afresh); a
Region in a `PageBuilder` (it builds again when drawn); a template that leaves every Region 0 wide or
tall where the Flow cannot move on (below other content it moves to the next page instead); a Flow
with no height bound (in a Row or a table cell, every line would land in region 1). Content larger
than every Region is placed clipped in the next fresh Region and reported once, by the overflow
policy; content wider than its Region is drawn past it, as CSS does, and reported (`overflow-wide`);
content that ends exactly at a Region's end opens no further page.

**What it is not:** no spanning element across Regions yet - additive later.
Whether a heading may end a column alone is the author's call (`keepTogether`), not the Flow's.
`Flow` and `Region` stay experimental until `SplitView` and a hand-built template prove them.

---

## 7. Decisions — LOCKED (2026-06-11)

1. **Naming:** `Column` / `Row` (Flutter/CSS-familiar). ✅
2. **Inline mixed text:** `Text([span("a", {bold:true}), span("b")])`; `Text("plain")` too. ✅
3. **`bold` / `italic` as booleans** (not `weight`/`style`). ✅
4. **Named colors: the FULL CSS set** (~148 names incl. `transparent`). ✅
5. **Border radius: build it now** — into the `Rect` IR + backend; `Box`/`Image` get `radius`. ✅
6. **Header/footer: in v1** — `Page({header, footer}, body)`, repeated on every physical page. ✅
7. **Alignment: full `justify` + `align` in v1.** ✅
8. **Keep the class/engine API exported** alongside the factories. ✅

---

## 8. Foundation — build BEFORE the API layer (so we touch it once)

Ordered, each its own verified slice (sample stays byte-identical where it can; new features get tests):

1. **Opacity** — `alpha` on the IR color + `ExtGState` (`/ca`, `/CA`) in `PdfBackend`. Unlocks RGBA/ARGB.
2. **Border radius** — rounded-rectangle path in the `Rect` IR + backend (Bézier corners); `clip` for
   rounded images. Box/Image `radius`.
3. **Horizontal layout** — a `RowElement` + a horizontal flex helper (mirror of the vertical engine);
   it must also fragment (basis for `Grid`/`Table` later). Biggest piece.
4. **Full alignment** — `justify` (start/center/end/between/around) + `align` (start/center/end/stretch)
   in both the vertical and horizontal flex helpers.
5. **Header/footer** — the page driver lays out `header`/`footer` on every physical page (fixed bands;
   body gets the remaining height). Interacts with pagination.
6. _(carried)_ relax the validator's 0-height rejection (thin dividers).

Foundation-free (data/sugar) but landed with the API layer: the **full CSS color table**.

---

## 9. Sequence (one clean pass)

1. ✅ Lock this design (done).
2. ✅ **Foundation** §8: opacity → radius → horizontal/`Row` → alignment → header/footer (done).
3. ✅ **API layer** (`src/lib/api/`): `toColor` + CSS table, then every factory, on the complete engine
   (done 2026-06-16: color/insets, Text/span/Paragraph, Column/Row, Box, Padding, Spacer/Expanded,
   Divider, Image, Document/Page + `renderPdf`/`renderToBytes`, and the `descriptor` type→factory
   registry binding seam).
4. ✅ **Rewrite the showcase** against the new API — the canonical example + DX regression check (done).
5. ✅ Update `README` to the real, now-rich API (done).

> **Status: API BUILT (2026-06-16).** The vocabulary above ships. Next: Grid/Table (built on Row/Column).

---

## 10. Font management - `addFont` (managed, not pass-through) - NEW 2026-06-21

**Problem with the shipped API.** Custom fonts go through `renderToBytes(doc, { fonts: { Inter: bytes } })`:
you read the file yourself, then bury the registration in the OUTPUT call, then must remember to pass it
every time. Pass-and-forget. No query, no clear "this font is named Inter." This is the anti-pattern we
are leaving.

**The fix.** A font is a Document resource: you register it once on the document; it remembers, manages
and embeds it. The render call says nothing about fonts.

```ts
const doc = Document([Page({ size: "A4" }, [Text("Hi", { font: "Inter" })])]);

doc.addFont("Inter", "Inter-Regular.ttf"); // a path (Node reads it)
doc.addFont("Brand", { normal: "B.ttf", bold: "B-Bold.ttf" }); // a styled family

doc.getFonts(); // ["Inter", "Brand"]

// From a URL - async, because the fetch happens NOW, exactly as a path is read now:
await doc.addFontFromUrl("Inter", "https://cdn.example/Inter-Regular.ttf");
await doc.addFontFromUrl("Brand", { normal: ".../B.ttf", bold: ".../B-Bold.ttf" });
doc.hasFont("Inter"); // true

await renderToBytes(doc); // pure output - the fonts are already in the document
```

### Typed surface

```ts
/** What you hand `addFont`: a file path (Node reads it), raw bytes (browser), or a styled family. */
type FontSource = string | Uint8Array | FontFamily;

interface FontFamily {
  normal: string | Uint8Array;
  bold?: string | Uint8Array;
  italic?: string | Uint8Array;
  boldItalic?: string | Uint8Array;
}

// methods on the object `Document(...)` returns:
addFont(name: string, source: FontSource): this; // chainable; re-adding a name overwrites
getFonts(): string[]; // the registered names
hasFont(name: string): boolean;
```

| Method                  | Purpose                                 | Returns            |
| ----------------------- | --------------------------------------- | ------------------ |
| `addFont(name, source)` | register a font (path / bytes / family) | `this` (chainable) |
| `getFonts()`            | the registered names                    | `string[]`         |
| `hasFont(name)`         | is it registered?                       | `boolean`          |

### The rule that makes it worth it - DOCUMENT IT

> **Registered is not embedded.** A font is embedded ONLY if it is actually used (some `Text({ font })`
> references it). Unused registered fonts are dropped at render and cost zero bytes (proven: registering
> an unused font produces a byte-identical PDF). Used faces are subsetted and FlateDecode-compressed. So
> register a whole library freely - you pay only for what you set.

This is exactly why there is **no `removeFont` / `deregisterFont`**: the auto-drop already keeps the
output lean, so removal would be ceremony. (Added later only if a real need appears - preventing
accidental use, or freeing memory in a long-lived process.)

### Consistency - the same shape for the other resources

Fonts are the first managed resource. The same `add* / get* / has*` pattern is the target for the other
pass-through render options, so the Document stays one consistent container and we never bolt on a
second shape:

- **Images** (when registered rather than inline): `addImage` / `getImages` / `hasImage`.
- **Attachments** (ZUGFeRD embedded files, today `renderPdf(doc, { attachments })`): `addAttachment` / ...
- Metadata stays declarative on `Document({ meta })`.

### LOCKED (2026-06-21)

1. Verb family: **`add` / `get` / `has`** (collection idiom; generalizes to image/attachment). ✅
2. `addFont(name, source)` with `source = path | bytes | family`. ✅
3. **No `removeFont`** - unused fonts auto-drop; documented as the headline rule. ✅
4. Lives as **Document methods** (`doc.addFont(...)`), returns `this` for chaining. ✅
5. `renderToBytes(doc, { fonts })` kept for back-compat, but `addFont` is THE way. ✅

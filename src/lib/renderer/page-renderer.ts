import { pageFormats, PageSize } from "../constants/page-sizes.ts";
import { PageElement, resolvePageContentBox } from "../elements/page-element.ts";
import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { RendererRegistry, type RenderScope } from "../utils/renderer-registry.ts";
import { Orientation } from "../common/pdf-config.ts";
import { IRNode } from "../ir/display-list.ts";
import { IDENTITY, applyAffine, isIdentity, multiply, type Affine } from "../common/affine.ts";
import { PdfBackend } from "./pdf-backend.ts";
import { PositionedRenderer } from "./positioned-renderer.ts";

type SideChannel = Extract<IRNode, { type: "link" | "formfield" | "anchor" | "outline" }>;

/** The page's side-channel nodes, each with the matrix its content is drawn through: annotations and
 *  jump targets live in page space, so the `cm` the content stream applies is applied to them here. */
function sideChannels(nodes: IRNode[]): { node: SideChannel; matrix: Affine }[] {
  const stack: Affine[] = [IDENTITY];
  const out: { node: SideChannel; matrix: Affine }[] = [];
  for (const node of nodes) {
    const matrix = stack[stack.length - 1]!;
    if (node.type === "transform-push") stack.push(multiply(matrix, node.matrix));
    else if (node.type === "transform-pop") stack.pop();
    else if (
      node.type === "link" ||
      node.type === "formfield" ||
      node.type === "anchor" ||
      node.type === "outline"
    ) {
      out.push({ node, matrix });
    }
  }
  return out;
}

/** A box's corners through `m`, counterclockwise from its bottom-left - the order /QuadPoints wants. */
function corners(m: Affine, x: number, y: number, width: number, height: number) {
  return [
    applyAffine(m, x, y),
    applyAffine(m, x + width, y),
    applyAffine(m, x + width, y + height),
    applyAffine(m, x, y + height),
  ];
}

/** The top of a jump target as drawn; `y` is its unturned top in page space. */
function targetTop(
  node: { x: number; y: number; width: number; height: number },
  matrix: Affine,
): number {
  if (isIdentity(matrix)) return node.y;
  return Math.max(
    ...corners(matrix, node.x, node.y - node.height, node.width, node.height).map(([, y]) => y),
  );
}

export class PageRenderer {
  static async render(page: PageElement, objectManager: PDFObjectManager): Promise<number> {
    const { children, config, header, footer } = page.getProps();
    RendererRegistry.beginPage(objectManager); // an element may be drawn once per page
    // A page is the outermost box: its children's offsets are page coordinates. Its content box is the
    // frame a `Positioned` with no `relative` ancestor was placed against.
    const scope: RenderScope = {
      origin: { x: 0, y: 0 },
      frame: resolvePageContentBox(config!).origin, // config is resolved by layout
    };

    // Header (top band) and footer (bottom band) sit around the body and repeat on every
    // physical page; they are placed by `PageElement.calculateLayout` / the page driver.
    const renderables = [...(header ? [header] : []), ...children, ...(footer ? [footer] : [])];

    // Page geometry (also the MediaBox below). Needed up front because flipping the
    // display list to PDF coordinates uses the page height. config is fully resolved
    // by the layout pass; fall back to the document default rather than asserting.
    let [width, height] = config?.customSize ?? pageFormats[config?.pageSize ?? PageSize.A4];
    if (config?.orientation === Orientation.landscape) {
      [width, height] = [height, width];
    }

    // Collect the whole page as a display list (top-left coordinates), flip it to PDF
    // coordinates at this one seam, then serialize once. Serializing registers the
    // fonts/images used below, so it must run before the resource section.
    // The page is the outermost stacking context: header, body and footer share one paint order.
    const nodes: IRNode[] = await PositionedRenderer.paintStacked(
      renderables,
      objectManager,
      scope,
    );
    // Accessible tagging: one struct context per page (allocates its StructParents index), threaded into
    // serialize so each drawable node is wrapped in marked content. Undefined = tagging off (byte-identical).
    const structCtx = objectManager.struct.enabled ? objectManager.struct.beginPage() : undefined;
    const flipped = PdfBackend.flipY(nodes, height);
    const pageContent = PdfBackend.serialize(flipped, objectManager, structCtx);

    // Add the page content as a new object (FlateDecode-compressed when enabled). The /Length is
    // computed inside, with an explicit EOL before `endstream` (PDF/A clause 6.1.7.1).
    const contentObjectNumber = objectManager.addContentStream(pageContent);

    // Get the parent object number dynamically (linked with the page object)
    const parentObjectNumber = objectManager.getParentObjectNumber(); // Get parent object number

    // Page object with MediaBox
    // - Get all fonts and add it to the page (reference)
    objectManager.registerFont("Helvetica");
    const fontReferences: string[] = [];
    objectManager.getAllFontsRaw().forEach((value, _key) => {
      const fontRef = `/F${value.fontIndex} ${value.resourceIndex} 0 R`;
      fontReferences.push(fontRef);
    });

    // - Get all images and add it to the page (reference)
    const imageReferences: string[] = [];
    objectManager.getAllImagesRaw().forEach((value) => {
      const imageRef = `/IM${value} ${value} 0 R`;
      imageReferences.push(imageRef);
    });
    const imageCode =
      imageReferences.length > 0
        ? "/ProcSet [/PDF /Text /ImageB /ImageC /ImageI] /XObject <<\n" +
          imageReferences.join("\n") +
          "\n>>\n"
        : "";

    // - Transparency (ExtGState) references, registered during serialize above
    const extGStateReferences: string[] = [];
    objectManager.getAllExtGStatesRaw().forEach((objectNumber, name) => {
      extGStateReferences.push(`/${name} ${objectNumber} 0 R`);
    });
    const extGStateCode =
      extGStateReferences.length > 0
        ? "/ExtGState <<\n" + extGStateReferences.join("\n") + "\n>>\n"
        : "";

    // - Gradient shadings (color-glyph fills), registered during serialize above
    const shadingReferences: string[] = [];
    objectManager.getAllShadingsRaw().forEach((objectNumber, name) => {
      shadingReferences.push(`/${name} ${objectNumber} 0 R`);
    });
    const shadingCode =
      shadingReferences.length > 0 ? "/Shading <<\n" + shadingReferences.join("\n") + "\n>>\n" : "";

    // Hyperlinks: a `Link` IR node drew nothing into the content stream - here its (already Y-flipped)
    // rect + href become a /Link annotation object. `/Border [0 0 0]` hides the default visible frame;
    // the URL is escaped like any PDF literal string. Refs are collected into the page's /Annots below.
    const num = (n: number) => Number(n.toFixed(2));
    const placed = sideChannels(flipped);
    const annotRefs: string[] = [];
    for (const { node, matrix } of placed) {
      if (node.type !== "link" && node.type !== "formfield") continue;
      // Tagged, every annotation names its structure element (PDF/UA 7.18).
      const structKey = structCtx ? node.structKey : undefined;
      const structParent =
        structKey === undefined ? undefined : objectManager.struct.annotationParent(structKey);
      const tag = (obj: number) => {
        if (structKey !== undefined) {
          objectManager.struct.linkAnnotation(structKey, obj, structCtx!.structParents);
        }
      };
      // A form field: build its Widget annotation + register it as an /AcroForm field (the logic lives in
      // forms/acroform.ts), then reference it here in the page /Annots - the same side channel as a link.
      if (node.type === "formfield") {
        const widget = objectManager.acroform.addField(node, objectManager, structParent);
        tag(widget);
        annotRefs.push(`${widget} 0 R`);
        continue;
      }
      // Turned, the link is the quadrilateral its content is drawn in, inside its bounds as /Rect.
      let rect = `[${num(node.x)} ${num(node.y)} ${num(node.x + node.width)} ${num(node.y + node.height)}]`;
      let quad = "";
      if (!isIdentity(matrix)) {
        const points = corners(matrix, node.x, node.y, node.width, node.height);
        const xs = points.map(([x]) => x);
        const ys = points.map(([, y]) => y);
        rect = `[${[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(num).join(" ")}]`;
        quad = ` /QuadPoints [${points.flat().map(num).join(" ")}]`;
      }
      // Either an external URL (/URI) or an internal named destination (/GoTo, resolved via /Names /Dests).
      // The Link IR guarantees exactly one is set; prefer `dest` when present.
      const action =
        node.dest !== undefined
          ? `/A << /S /GoTo /D ${objectManager.pdfString(node.dest)} >>`
          : `/A << /S /URI /URI ${objectManager.pdfUri(node.href ?? "")} >>`;
      const tagged =
        structParent === undefined
          ? ""
          : ` /StructParent ${structParent} /Contents ${objectManager.pdfString(node.alt ?? "")}`;
      const annot = objectManager.addObject(
        `<< /Type /Annot /Subtype /Link /Rect ${rect}${quad} /Border [0 0 0] ${action}${tagged} >>`,
      );
      tag(annot);
      annotRefs.push(`${annot} 0 R`);
    }
    const annotsCode = annotRefs.length > 0 ? ` /Annots [${annotRefs.join(" ")}]` : "";

    // Tagging only: /StructParents links this page's marked content to the ParentTree, /Tabs /S makes the
    // logical structure order the tab/reading order (a PDF/UA requirement).
    const structAttrs = structCtx ? ` /StructParents ${structCtx.structParents} /Tabs /S` : "";
    const pageObject = `<< /Type /Page /Parent ${parentObjectNumber} 0 R /Contents ${contentObjectNumber} 0 R /Resources <<\n/Font <<\n${fontReferences.join(
      "\n",
    )}\n>>\n${imageCode}${extGStateCode}${shadingCode}>>\n/MediaBox [0 0 ${width} ${height}]${structAttrs}${annotsCode} >>`;

    // Add page as new object; register its object number with the struct tree (for /Pg refs), then return it.
    const pageObjNum = objectManager.addObject(pageObject);
    if (structCtx) objectManager.struct.setPageObject(structCtx.structParents, pageObjNum);

    // Bookmarks + named destinations: an `Outline`/`Anchor` IR node drew nothing; record it now that the
    // page's object number is known, at the top of what is drawn.
    // PDFRenderer builds /Outlines and /Names /Dests at the end.
    for (const { node, matrix } of placed) {
      if (node.type === "outline") {
        objectManager.outline.add({
          title: node.title,
          level: node.level,
          pageObjNum,
          top: targetTop(node, matrix),
        });
      } else if (node.type === "anchor") {
        objectManager.dests.add(node.name, { pageObjNum, top: targetTop(node, matrix) });
      }
    }
    return pageObjNum;
  }
}

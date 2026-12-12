import { comparePdfText } from "../text/pdf-text-string.ts";
import type { PDFObjectManager } from "../utils/pdf-object-manager.ts";

/**
 * Writes the document around its pages, once every page is written: the catalog, the subset font
 * programs, encryption, then the header, the objects, the xref table and the trailer. Returns the PDF.
 */
export async function writeDocument(objectManager: PDFObjectManager): Promise<string> {
  let pdfContent = "";

  // Add the catalog. XMP metadata (/Metadata) and embedded files (/AF + /Names/EmbeddedFiles)
  // are added only when present; with neither, the catalog is byte-identical to before.
  const catalogParts = [`/Type /Catalog /Pages ${objectManager.getParentObjectNumber()} 0 R`];

  const xmp = objectManager.getXmpMetadata();
  if (xmp) {
    const metadataObject = objectManager.addObject(
      `<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>\nstream\n${xmp}\nendstream`,
    );
    catalogParts.push(`/Metadata ${metadataObject} 0 R`);
  }

  const outputIntent = objectManager.getOutputIntent();
  if (outputIntent) {
    catalogParts.push(`/OutputIntents [${outputIntent} 0 R]`);
  }

  // The catalog has exactly one /Names dict; embedded files and named destinations are two entries in
  // it, so collect both and emit the /Names once (below).
  const namesParts: string[] = [];

  const attachments = objectManager.getAttachments();
  if (attachments.length > 0) {
    // The name-tree key is a text string like the /Filespec's /F and /UF, so it goes through the same
    // choke point - encoded and, in an encrypted file, enciphered. A name tree is SORTED by its keys
    // (a reader may search it), so the keys are ordered by their bytes first.
    const names = [...attachments]
      .sort((a, b) => comparePdfText(a.name, b.name))
      .map((a) => `${objectManager.pdfString(a.name)} ${a.filespec} 0 R`)
      .join(" ");
    const af = attachments.map((a) => `${a.filespec} 0 R`).join(" ");
    catalogParts.push(`/AF [${af}]`);
    namesParts.push(`/EmbeddedFiles << /Names [${names}] >>`);
  }

  // Accessible tagging: finalize the structure tree (emits StructTreeRoot + StructElems + ParentTree) and
  // fold /MarkInfo + /StructTreeRoot + /Lang into the catalog. Returns "" (no-op) when tagging is off.
  const structCatalog = objectManager.struct.finalize(objectManager);
  if (structCatalog) {
    catalogParts.push(structCatalog);
    // PDF/UA requires the viewer to show the document title (not the file name).
    catalogParts.push("/ViewerPreferences << /DisplayDocTitle true >>");
  }

  // Document outline (bookmarks): emit the /Outlines tree collected during page rendering. Returns
  // "" (no-op) when no Bookmark was placed, so a plain document's catalog is unchanged.
  const outlineCatalog = objectManager.outline.finalize(objectManager);
  if (outlineCatalog) catalogParts.push(outlineCatalog);

  // Interactive form fields: emit the catalog /AcroForm dict collected as pages rendered. Returns ""
  // (no-op) when no field was placed, so a plain document's catalog is unchanged.
  const acroformCatalog = objectManager.acroform.finalize(objectManager);
  if (acroformCatalog) catalogParts.push(acroformCatalog);

  // Named destinations (internal-link targets): a /Dests entry in the shared /Names dict.
  const destsNames = objectManager.dests.finalize(objectManager);
  if (destsNames) namesParts.push(destsNames);

  // Emit the single /Names dict if either embedded files or destinations contributed to it.
  if (namesParts.length > 0) catalogParts.push(`/Names << ${namesParts.join(" ")} >>`);

  const catalogObject = `<< ${catalogParts.join(" ")} >>`;
  objectManager.addObject(catalogObject);

  // Now that the render pass has revealed which glyphs each embedded font uses, fill the reserved
  // font objects with the subset font program (must happen before the objects are serialized).
  objectManager.finalizeCustomFonts();

  // Encrypt every registered stream + add the /Encrypt object (no-op unless a security handler was set).
  await objectManager.finalizeEncryption();

  // Header: version line + the PDF/A binary marker (the object manager owns it so its length matches
  // the xref offset calculation). Written last: rendering may have raised the version a feature needs.
  pdfContent += objectManager.getHeader();
  // Add rendered objects
  pdfContent += objectManager.getRenderedObjects();

  // Add XRef table and trailer
  const startxref = pdfContent.length;
  pdfContent += objectManager.getXRefTable();
  pdfContent += objectManager.getTrailerAndXRef(startxref);

  return pdfContent;
}

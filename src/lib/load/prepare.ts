import type { PDFElement } from "../elements/pdf-element.ts";
import { preloadStandardFonts } from "../utils/afm-parser.ts";
import { collectImageElements } from "./collect-images.ts";
import { resourcesOf, type ResourceOwner, type Resources } from "./resources.ts";

/**
 * What layout needs loaded before it starts, since it runs synchronously: the standard font metrics,
 * and everything behind a URL that the tree already holds. What a builder only creates during layout
 * is noted by that layout and loaded between layouts (`Resources.loadNoted`).
 */
export async function prepareLayout(root: PDFElement, owner: ResourceOwner): Promise<Resources> {
  await preloadStandardFonts();
  const resources = resourcesOf(owner);
  for (const element of collectImageElements(root)) element.noteLoads(resources);
  await resources.loadNoted();
  return resources;
}

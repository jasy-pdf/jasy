import type { RenderScope } from "../utils/renderer-registry.ts";
import {
  BoxFit,
  CustomUrlImage,
  ImageElement,
  type CustomBytesImage,
} from "../elements/image-element.ts";
import { bytesFromLatin1 } from "../utils/bytes.ts";
import {
  applyContainFit,
  applyCoverFit,
  applyFillFit,
  applyFitNone,
  decodePngToRgbFlate,
  jpegColor,
  naturalSize,
} from "../utils/image-helper.ts";
import { PDFObjectManager } from "../utils/pdf-object-manager.ts";
import { IRNode, Image, isRounded } from "../ir/display-list.ts";
import { resolveRadius } from "../common/radius.ts";

export class ImageRenderer {
  static async render(
    imageElement: ImageElement,
    objectManager: PDFObjectManager,
    scope: RenderScope,
  ): Promise<IRNode[]> {
    // Load the image and convert it in a binary string
    const {
      x: ownX,
      y: ownY,
      width,
      height,
      image: given,
      fit,
      radius: radiusSpec,
      align,
      alt,
    } = imageElement.getProps();
    // Its own position is relative to `scope.origin`; the IR wants page coordinates.
    const x = scope.origin.x + (ownX ?? 0);
    const y = scope.origin.y + (ownY ?? 0);
    // An image from a URL is read from what the Load layer fetched; any other carries its own bytes.
    const image = given instanceof CustomUrlImage ? loadedImage(objectManager, given.url) : given;
    const imageType = await image.getImageType(); // For the moment we can handle `png` and `jpg/jpeg` files
    const fileData = await image.getFileData();
    const dimensions = await image.getImageDimensions();
    // Laid out at its own size in points; the pixels only describe the XObject.
    const own = naturalSize(dimensions);

    if (!fileData) {
      throw new Error("File data cannot be `null`");
    }

    // JPEG embeds raw (PDF decodes DCTDecode natively). PNG is not a valid Flate stream,
    // so decode it to raw DeviceRGB samples that the FlateDecode XObject path expects.
    let embedData = fileData;
    let smask: string | undefined;
    // A JPEG is embedded as it is, so it keeps the color space it was saved in; a PNG becomes RGB.
    const color = imageType === "DCTDecode" ? jpegColor(bytesFromLatin1(fileData)) : undefined;
    if (imageType === "FlateDecode") {
      const decoded = await decodePngToRgbFlate(bytesFromLatin1(fileData));
      embedData = decoded.data;
      smask = decoded.smask;
    }

    // The box laid out for it; `fit` decides what is drawn in it and where.
    const box = {
      x,
      y,
      width: width ?? own.width,
      height: height ?? own.height,
    };
    const fitted =
      fit === BoxFit.cover
        ? applyCoverFit(own.width, own.height, box.width, box.height, align)
        : fit === BoxFit.contain
          ? applyContainFit(own.width, own.height, box.width, box.height, align)
          : fit === BoxFit.none
            ? applyFitNone(own.width, own.height, box.width, box.height, align)
            : applyFillFit(box.width, box.height);

    const radius = resolveRadius(radiusSpec, box.width, box.height);
    // Anything but `fill` may leave the box, so it is clipped to it; a radius rounds the box too.
    const wantsClip = fit !== BoxFit.fill || isRounded(radius);

    // The fitted geometry becomes a display-list primitive; the backend registers
    // the XObject and emits the placement (+ clip, rounded when a radius is set).
    const node: Image = {
      type: "image",
      x: x + fitted.offsetX,
      y: y + fitted.offsetY,
      width: fitted.width,
      height: fitted.height,
      intrinsicWidth: dimensions.width,
      intrinsicHeight: dimensions.height,
      data: embedData,
      imageType,
      ...(color ? { color } : {}),
      ...(dimensions.orientation ? { orientation: dimensions.orientation } : {}),
      ...(smask ? { smask } : {}),
      ...(radius ? { radius } : {}),
      ...(wantsClip ? { clip: box } : {}),
    };

    // Accessible tagging: an image WITH alt text is a Figure; without, it stays untagged and the backend
    // treats it as decoration (an Artifact). One struct element per image.
    if (objectManager.struct.enabled && alt) {
      node.tag = {
        role: "Figure",
        key: objectManager.struct.openElement(imageElement.structId, "Figure", { alt }),
      };
    }

    return [node];
  }
}

/** An image the Load layer fetched before the layout that is drawn; not there is a bug, not a gap. */
function loadedImage(om: PDFObjectManager, url: string): CustomBytesImage {
  const image = om.resources?.image(url, false);
  if (!image) throw new Error(`@jasy/pdf: the image at ${url} was drawn before it was loaded`);
  return image;
}

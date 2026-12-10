import type { CustomBytesImage } from "../elements/image-element.ts";
import { decodePngToRgbFlate, jpegColor } from "../utils/image-helper.ts";
import { bytesFromLatin1 } from "../utils/bytes.ts";
import { Image } from "../ir/display-list.ts";

// Builds an `Image` IR node for an emoji drawn as a 1em square seated on the baseline (mostly above
// it, a little below - like a text glyph). The image was loaded by the Load layer before layout.
export async function emojiImageNode(
  img: CustomBytesImage,
  x: number,
  baselineY: number,
  em: number,
): Promise<Image> {
  const imageType = await img.getImageType();
  const fileData = await img.getFileData();
  const dims = await img.getImageDimensions();

  // JPEG embeds raw; PNG is decoded to DeviceRGB + an /SMask alpha channel (transparency).
  let data = fileData;
  let smask: string | undefined;
  const color = imageType === "DCTDecode" ? jpegColor(bytesFromLatin1(fileData)) : undefined;
  if (imageType === "FlateDecode") {
    const decoded = await decodePngToRgbFlate(bytesFromLatin1(fileData));
    data = decoded.data;
    smask = decoded.smask;
  }

  return {
    type: "image",
    x,
    y: baselineY - em * 0.82,
    width: em,
    height: em,
    intrinsicWidth: dims.width,
    intrinsicHeight: dims.height,
    data,
    imageType,
    ...(color ? { color } : {}),
    ...(smask ? { smask } : {}),
  };
}

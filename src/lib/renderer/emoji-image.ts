import { CustomBytesImage } from "../elements/image-element.ts";
import { decodePngToRgbFlate, jpegColor } from "../utils/image-helper.ts";
import { bytesFromLatin1 } from "../utils/bytes.ts";
import { Image } from "../ir/display-list.ts";

// Per-URL fetch cache (process-wide): an emoji image is fetched once, however many times it appears.
const cache = new Map<string, Promise<Uint8Array | null>>();
const FETCH_TIMEOUT_MS = 5000; // a slow CDN must not stall the whole render

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  const cached = cache.get(url);
  if (cached) return cached;

  const pending = (async (): Promise<Uint8Array | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const r = await fetch(url, { signal: controller.signal });
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    } catch {
      return null; // offline / 404 / timeout -> null; the caller leaves a blank gap (graceful)
    } finally {
      clearTimeout(timer);
    }
  })();

  cache.set(url, pending);
  // Cache only SUCCESSFUL results: drop a failure so a transient error (offline) can be retried later.
  void pending.then((bytes) => {
    if (!bytes && cache.get(url) === pending) cache.delete(url);
  });
  return pending;
}

/**
 * Twemoji-style URL: base + the lowercase hex code points joined by "-" + "." + format (".../1f600.png",
 * ".../1f1e9-1f1ea.png"). A VS16 is left out of the name unless the sequence holds a ZWJ - Twemoji's own
 * rule, so "❤️" is "2764" and "🏳️‍🌈" is "1f3f3-fe0f-200d-1f308".
 */
export function emojiImageUrl(emoji: string, source: { url: string; format: string }): string {
  const codePoints = [...emoji].map((c) => c.codePointAt(0)!);
  const named = codePoints.includes(0x200d) ? codePoints : codePoints.filter((cp) => cp !== 0xfe0f);
  return `${source.url}${named.map((cp) => cp.toString(16)).join("-")}.${source.format}`;
}

// Builds an `Image` IR node for an emoji drawn as a 1em square seated on the baseline (mostly above
// it, a little below - like a text glyph), or null when the fetch/decode fails.
export async function emojiImageNode(
  emoji: string,
  source: { url: string; format: string },
  x: number,
  baselineY: number,
  em: number,
): Promise<Image | null> {
  const bytes = await fetchBytes(emojiImageUrl(emoji, source));
  if (!bytes) return null;

  const img = new CustomBytesImage(bytes);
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

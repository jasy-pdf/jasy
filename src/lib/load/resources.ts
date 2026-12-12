import {
  CustomBytesImage,
  CustomImage,
  IMAGE_FETCH_LIMITS,
  ImageUrlError,
} from "../elements/image-element.ts";
import type { ImageDimensions } from "../utils/image-helper.ts";
import { fetchBytes } from "../utils/fetch-bytes.ts";
import { svgSize, svgToIr, type SvgSize } from "../svg/index.ts";

/** An SVG from a URL, read: its markup and its own size. */
export interface LoadedSvg {
  source: string;
  size: SvgSize;
}

type Kind = "image" | "svg" | "emoji";

/** A slow emoji CDN must not stall the render: a missing emoji falls back, a missing image cannot. */
const EMOJI_FETCH_LIMITS = { timeoutMs: 5_000, maxBytes: IMAGE_FETCH_LIMITS.maxBytes };

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isRaster = (b: Uint8Array | undefined): boolean => !!b && (isJpeg(b) || isPng(b));

// Emoji images are shared by every render in the process: one CDN file per emoji, named by its code
// points, so a server rendering a thousand documents asks for each once. Only a success is kept - an
// emoji that failed (offline) is asked for again by the next render. `emojiReady` is answered
// synchronously, so an emoji some render already loaded never costs a layout again.
const emojiPending = new Map<string, Promise<Uint8Array>>();
const emojiReady = new Map<string, Uint8Array>();

function fetchEmoji(url: string): Promise<Uint8Array> {
  let pending = emojiPending.get(url);
  if (!pending) {
    pending = fetchBytes(url, "emoji image", ImageUrlError, EMOJI_FETCH_LIMITS);
    emojiPending.set(url, pending);
    const forget = () => emojiPending.get(url) === pending && emojiPending.delete(url);
    void pending.then((bytes) => {
      if (isRaster(bytes)) emojiReady.set(url, bytes);
      forget();
    }, forget);
  }
  return pending;
}

/** The object a render's `Resources` belong to - its object manager, which reads them and never fills them. */
export interface ResourceOwner {
  resources?: Resources;
  /** An emoji arrived or failed: what the metrics answer about a glyph has changed. */
  glyphSourcesChanged(): void;
}

/** The `Resources` of `owner`'s render, created on first use. */
export function resourcesOf(owner: ResourceOwner): Resources {
  return (owner.resources ??= new Resources(() => owner.glyphSourcesChanged()));
}

/**
 * What one render has loaded: everything behind a URL - an image, an SVG, an emoji image - each URL
 * fetched once whatever it is used as, and the images an author supplies as their own `CustomImage`.
 *
 * Layout and the producers only READ it. What they ask for and do not find is NOTED, and the Load layer
 * loads it between layouts (`loadNoted`) - layout never waits. A note that could change a size
 * (`changesSize`) makes the driver lay out once more; one that only the drawing needs does not.
 */
export class Resources {
  /** The bytes behind each URL this render fetched, whatever they were asked for as. */
  private readonly bytes = new Map<string, Uint8Array>();
  /** A file's fetch while it runs: an emoji at the same URL waits for it instead of asking again. */
  private readonly fetchingFile = new Map<string, Promise<Uint8Array>>();
  private readonly images = new Map<string, CustomBytesImage>();
  private readonly svgs = new Map<string, LoadedSvg>();
  /** An emoji image, or `null` for one that did not load - the text then falls back. */
  private readonly emoji = new Map<string, CustomBytesImage | null>();
  /** An author's image after its `init()`: its size, or `null` when it cannot tell - the renderer says why. */
  private readonly own = new WeakMap<CustomImage, ImageDimensions | null>();

  private readonly notedUrls = new Map<string, Set<Kind>>();
  /** A sequence's code-point images: what it is drawn from if its own image does not load. */
  private readonly notedParts = new Map<string, readonly string[]>();
  private readonly notedOwn = new Set<CustomImage>();
  private sizeNoted = false;
  /** A size waits for a URL - something with a name, that a later layout asks for by the same one. */
  private urlSizeNoted = false;
  /** A size waits for an author's own image. */
  private ownSizeNoted = false;
  /** The own images the last load fetched for a size, and whether a layout has read one since. */
  private ownLoaded = new Set<CustomImage>();
  private ownLoadUsed = false;

  /** Moves whenever something a size waited for arrives: a size measured before it is stale. */
  epoch = 0;

  /** `glyphsChanged`: an emoji arrived or failed, so what the metrics answer has changed. */
  constructor(private readonly glyphsChanged: () => void = () => {}) {}

  /** The image at `url`, decoded far enough to know its size. Unknown yet: noted. */
  image(url: string, forSize: boolean): CustomBytesImage | undefined {
    const image = this.images.get(url);
    if (!image) this.note(url, "image", forSize);
    return image;
  }

  /** The SVG at `url`, read. Unknown yet: noted. */
  svg(url: string, forSize: boolean): LoadedSvg | undefined {
    const svg = this.svgs.get(url);
    if (!svg) this.note(url, "svg", forSize);
    return svg;
  }

  /**
   * The emoji image at `url`: the image, `null` when it did not load, `undefined` when it was not
   * tried yet (noted; layout assumes it will come, so nothing moves for an emoji that does). `parts`,
   * for a sequence: the images of its code points, which it falls back to - loaded in the same step
   * when its own fails, so the one repeated layout already knows them.
   */
  emojiImage(url: string, parts?: () => readonly string[]): CustomBytesImage | null | undefined {
    let image = this.emoji.get(url);
    if (image === undefined) {
      const ready = emojiReady.get(url);
      if (ready) this.emoji.set(url, (image = new CustomBytesImage(ready)));
    }
    if (image === undefined) {
      this.note(url, "emoji", true);
      if (parts && !this.notedParts.has(url)) this.notedParts.set(url, parts());
    }
    return image;
  }

  /** The size of an author's own image, once its `init()` ran. Not run yet: noted. */
  ownImage(image: CustomImage, forSize: boolean): ImageDimensions | undefined {
    const dims = this.own.get(image);
    if (dims === undefined) {
      this.notedOwn.add(image);
      if (forSize) this.sizeNoted = this.ownSizeNoted = true;
    } else if (this.ownLoaded.has(image)) this.ownLoadUsed = true;
    return dims ?? undefined;
  }

  /**
   * Whether anything was noted, and whether a size waits for it that loading will give. A URL always
   * will. An author's own image is known only by identity, so one a builder creates anew on every
   * layout is new on every layout and never read again once loaded: when no layout read what the last
   * load brought, loading own images is getting nowhere, and the layout stops waiting for them.
   */
  get noted(): { any: boolean; changesSize: boolean } {
    const any = this.notedUrls.size > 0 || this.notedOwn.size > 0;
    const ownProgress = this.ownLoaded.size === 0 || this.ownLoadUsed;
    return { any, changesSize: this.urlSizeNoted || (this.ownSizeNoted && ownProgress) };
  }

  private note(url: string, kind: Kind, forSize: boolean): void {
    let kinds = this.notedUrls.get(url);
    if (!kinds) this.notedUrls.set(url, (kinds = new Set()));
    kinds.add(kind);
    if (forSize) this.sizeNoted = this.urlSizeNoted = true;
  }

  /**
   * Loads everything noted, in parallel, each URL once. A dead image or SVG link throws, naming it - a
   * render without the picture it was asked for is not a render. An emoji that does not load is
   * remembered as missing, and its text falls back - for a sequence, to its code points' images.
   */
  async loadNoted(): Promise<void> {
    const urls = [...this.notedUrls];
    const parts = new Map(this.notedParts);
    const own = [...this.notedOwn];
    const sized = this.noted.changesSize;
    if (this.ownSizeNoted) {
      this.ownLoaded = new Set(own);
      this.ownLoadUsed = false;
    }
    this.notedUrls.clear();
    this.notedParts.clear();
    this.notedOwn.clear();
    this.sizeNoted = this.urlSizeNoted = this.ownSizeNoted = false;
    if (urls.length === 0 && own.length === 0) return;

    await Promise.all([
      ...urls.map(([url, kinds]) => this.loadUrl(url, kinds, parts.get(url))),
      ...own.map((image) => this.loadOwn(image)),
    ]);
    // Only a load the layout repeats for moves the epoch: a layout keeps what it built (a Flow its
    // filled Regions) across a load that only the drawing needed.
    if (sized) this.epoch++;
    if (urls.some(([, kinds]) => kinds.has("emoji"))) this.glyphsChanged();
  }

  private async loadUrl(url: string, kinds: Set<Kind>, parts?: readonly string[]): Promise<void> {
    const asFile = kinds.has("image") || kinds.has("svg");
    let bytes = this.bytes.get(url) ?? emojiReady.get(url);
    let failure: unknown;
    if (!bytes) {
      try {
        // An emoji alone takes the shared, short-fused fetch; a file the document needs, the full one.
        bytes = await (asFile
          ? this.fetchFile(url, kinds)
          : (this.fetchingFile.get(url) ?? fetchEmoji(url)));
        this.bytes.set(url, bytes);
      } catch (e) {
        if (!(e instanceof ImageUrlError)) throw e;
        failure = e;
      }
    }

    if (kinds.has("emoji") && !this.emoji.has(url)) {
      const loaded = isRaster(bytes);
      this.emoji.set(url, loaded ? new CustomBytesImage(bytes!) : null);
      if (!loaded && parts) {
        const tried = parts.filter((part) => !this.emoji.has(part));
        await Promise.all(tried.map((part) => this.loadUrl(part, new Set(["emoji"]))));
      }
    }
    if (failure && asFile) throw failure;
    if (kinds.has("image")) this.readImage(url, bytes!);
    if (kinds.has("svg")) this.readSvg(url, bytes!);
  }

  private fetchFile(url: string, kinds: Set<Kind>): Promise<Uint8Array> {
    let pending = this.fetchingFile.get(url);
    if (!pending) {
      const what = kinds.has("svg") ? "SVG" : "image";
      pending = fetchBytes(url, what, ImageUrlError, IMAGE_FETCH_LIMITS);
      this.fetchingFile.set(url, pending);
    }
    return pending;
  }

  private readImage(url: string, bytes: Uint8Array): void {
    if (this.images.has(url)) return;
    if (!isRaster(bytes)) {
      // An error page answers with a 200 often enough to name it rather than fail deep inside.
      const markup = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart()[0] === "<";
      throw new ImageUrlError(
        `the file at ${url} is ${markup ? "markup (an HTML page, or an SVG - pass that to Svg(url))" : "not an image we can embed"} - jasy embeds PNG and JPEG`,
      );
    }
    this.images.set(url, new CustomBytesImage(bytes));
  }

  private readSvg(url: string, bytes: Uint8Array): void {
    if (this.svgs.has(url)) return;
    const source = new TextDecoder().decode(bytes);
    try {
      // The whole drawing is walked once, so an element outside the subset fails here, by its URL.
      svgToIr(source, { x: 0, y: 0, width: 1, height: 1 });
      this.svgs.set(url, { source, size: svgSize(source) });
    } catch (e) {
      throw new ImageUrlError(
        `the SVG at ${url} could not be read: ${String((e as Error)?.message ?? e)}`,
      );
    }
  }

  private async loadOwn(image: CustomImage): Promise<void> {
    if (this.own.has(image)) return;
    await image.init(true); // a render begins: an image that failed in an earlier one is tried again
    let dims: ImageDimensions | null;
    try {
      dims = image.dimensionsNow() ?? (await image.getImageDimensions());
    } catch {
      dims = null;
    }
    this.own.set(image, dims);
  }
}

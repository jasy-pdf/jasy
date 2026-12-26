import { Inflate, Unzlib, inflateSync, unzlibSync } from "fflate";

/**
 * Inflating with a ceiling, so a hostile or mistaken input cannot exhaust memory.
 *
 * Used by BOTH sides: the reader inflating a PDF stream, and the font path unpacking a WOFF table.
 * It lives in `utils/` for exactly that reason - the generate path must not import from `edit/`.
 *
 * fflate's `unzlibSync(data, { out })` is NOT usable for this: it truncates silently instead of failing.
 * Hence the streamed form - input in slices, so the total can be checked while it grows.
 */

/** Thrown when a stream expands past the ceiling; distinct from a stream that simply will not decode. */
export class PdfStreamTooLargeError extends Error {
  constructor(
    readonly limit: number,
    message: string,
  ) {
    super(`@jasy/pdf: ${message}`);
  }
}

export const DEFAULT_MAX_STREAM_SIZE = 64 * 1024 * 1024;

/** Only the granularity of the check: fflate buffers internally, so the abort lands one block past. */
const INPUT_SLICE = 16 * 1024;

/** DEFLATE's maximum expansion (a 258-byte match in its shortest encoding). A format property. */
const MAX_DEFLATE_RATIO = 1032;

/** fflate's error code for input that ends before the stream is complete (`FlateErrorCode.UnexpectedEOF`). */
const UNEXPECTED_EOF = 0;

/**
 * fflate's `FlateErrorCode.InvalidHeader` (6): `Unzlib.prototype.push` also raises this on `final` when fewer
 * than 4 bytes remain in the current slice buffer (e.g. a trailerless stream ending 1-3 bytes past a slice edge).
 */
const INVALID_HEADER = 6;

/**
 * Offset of the DEFLATE body inside a zlib stream, or -1 when `data` does not start with a plain zlib
 * header (RFC 1950: CM = 8, valid FCHECK, no preset dictionary).
 */
function zlibBodyOffset(data: Uint8Array): number {
  if (data.length < 2) return -1;
  const cmf = data[0];
  const flg = data[1];
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) | flg) % 31 !== 0 || (flg & 0x20) !== 0) return -1;
  return 2;
}

/**
 * Inflates a FlateDecode stream under a ceiling.
 *
 * Some producers (seen: PDFsharp-extended 1.3.0 embedding `factur-x.xml`) write a complete DEFLATE body but
 * omit the 4-byte Adler-32 trailer that closes a zlib stream. fflate then reports "unexpected EOF" (or "invalid zlib data", code 6, on short final slices) even though
 * every byte of the payload is present, and Acrobat, pdf.js and the ELSTER validator all accept the file. Only
 * that case is retried: with the zlib wrapper stripped, a stream whose DEFLATE body is itself cut short still
 * fails with the original error, and a corrupt DEFLATE body or an unsupported header is never forgiven.
 */
export function inflateBounded(data: Uint8Array, limit: number): Uint8Array {
  try {
    return inflateWithin(data, limit, false);
  } catch (e) {
    const body = zlibBodyOffset(data);
    const code = (e as { code?: number }).code;
    if ((code !== UNEXPECTED_EOF && code !== INVALID_HEADER) || body < 0) throw e;
    try {
      return inflateWithin(data.subarray(body), limit, true);
    } catch (retry) {
      // The body is truncated too: report the first error, which names the stream as a whole.
      if ((retry as { code?: number }).code === UNEXPECTED_EOF) throw e;
      throw retry;
    }
  }
}

function inflateWithin(data: Uint8Array, limit: number, raw: boolean): Uint8Array {
  // Too small to reach the ceiling even at maximum compression, so checking as it grows is pointless.
  // Nearly every stream in a real PDF lands here, which is why the guard costs nothing.
  if (data.length <= limit / MAX_DEFLATE_RATIO) return raw ? inflateSync(data) : unzlibSync(data);

  const parts: Uint8Array[] = [];
  let total = 0;

  const inflater = raw ? new Inflate() : new Unzlib();
  inflater.ondata = (chunk: Uint8Array) => {
    total += chunk.length;
    if (total > limit) {
      throw new PdfStreamTooLargeError(
        limit,
        `a stream in this PDF expands past the ${limit} byte limit for a single stream; if the file is ` +
          `genuinely that large, raise it with { maxStreamSize }`,
      );
    }
    parts.push(chunk);
  };

  for (let at = 0; at < data.length; at += INPUT_SLICE) {
    const end = Math.min(at + INPUT_SLICE, data.length);
    inflater.push(data.subarray(at, end), end >= data.length);
  }

  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

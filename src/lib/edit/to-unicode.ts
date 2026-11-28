/**
 * Reading a ToUnicode CMap: which glyph stands for which code points. A file is untrusted, so the reader
 * is linear and bounded; what it cannot make sense of it skips.
 */

interface CmapToken {
  kind: "hex" | "word" | "[" | "]";
  text: string;
  at: number;
}

/**
 * A CMap's tokens in ONE pass, nothing read twice: a comment and a string are skipped, a hex string and
 * a word kept. A file is untrusted, so no pattern here may backtrack - an unterminated string or hex
 * string ends the scan rather than being searched for again from every position.
 */
function cmapTokens(cmap: string): CmapToken[] {
  const out: CmapToken[] = [];
  const n = cmap.length;
  const delimiter = (c: string) => /[\s()<>[\]{}/%]/.test(c);
  let i = 0;
  while (i < n) {
    const c = cmap[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (c === "%") {
      while (i < n && cmap[i] !== "\n" && cmap[i] !== "\r") i++;
    } else if (c === "(") {
      let depth = 0;
      for (; i < n; i++) {
        const d = cmap[i];
        if (d === "\\") i++;
        else if (d === "(") depth++;
        else if (d === ")" && --depth === 0) break;
      }
      i++;
    } else if (c === "<" && cmap[i + 1] === "<") {
      i += 2;
    } else if (c === "<") {
      const end = cmap.indexOf(">", i);
      if (end < 0) break;
      out.push({ kind: "hex", text: cmap.slice(i + 1, end), at: i });
      i = end + 1;
    } else if (c === "[" || c === "]") {
      out.push({ kind: c, text: c, at: i++ });
    } else if (c === ">" || c === ")" || c === "{" || c === "}") {
      i++;
    } else {
      const start = i++;
      while (i < n && !delimiter(cmap[i]!)) i++;
      out.push({ kind: "word", text: cmap.slice(start, i), at: start });
    }
  }
  return out;
}

/** Where the `endcmap` OPERATOR stands - not the word in a comment or a string - or -1. */
export function endcmapAt(cmap: string): number {
  let at = -1;
  for (const t of cmapTokens(cmap)) if (t.kind === "word" && t.text === "endcmap") at = t.at;
  return at;
}

// More expanded range entries than two-byte codes exist twice over means a file built to stall us.
const MAX_RANGE_ENTRIES = 0x20000;

/** Glyph -> code points, out of a ToUnicode CMap's `bfchar` and `bfrange` sections. */
export function readToUnicode(cmap: string): Map<number, number[]> {
  const out = new Map<number, number[]>();
  // A hex string may hold whitespace anywhere, and an odd last digit stands for digit + 0.
  const digits = (h: string) => {
    const d = h.replace(/\s+/g, "");
    return d.length % 2 ? d + "0" : d;
  };
  // UTF-16BE; a lone last byte (a one-byte destination) is a code unit of its own.
  const units = (written: string) => {
    const hex = digits(written);
    const u: number[] = [];
    for (let i = 0; i < hex.length; i += 4) u.push(parseInt(hex.slice(i, i + 4), 16));
    return [...String.fromCharCode(...u)].map((c) => c.codePointAt(0)!);
  };
  const tokens = cmapTokens(cmap);
  const hexAt = (k: number) => (tokens[k]?.kind === "hex" ? tokens[k]!.text : undefined);
  let section: "bfchar" | "bfrange" | undefined;
  let budget = MAX_RANGE_ENTRIES;
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.kind === "word") {
      section =
        t.text === "beginbfchar" ? "bfchar" : t.text === "beginbfrange" ? "bfrange" : undefined;
      continue;
    }
    if (section === "bfchar") {
      const dst = hexAt(k + 1);
      if (t.kind === "hex" && dst !== undefined) out.set(parseInt(digits(t.text), 16), units(dst));
      k++;
    } else if (section === "bfrange" && t.kind === "hex" && hexAt(k + 1) !== undefined) {
      const from = parseInt(digits(t.text), 16);
      const to = parseInt(digits(hexAt(k + 1)!), 16);
      k += 2;
      const dst = tokens[k];
      // Identity-H codes are two bytes: a range past them is not one this font can hold.
      const valid = from <= to && to <= 0xffff && (budget -= to - from + 1) >= 0;
      if (dst?.kind === "[") {
        let g = from;
        for (k++; k < tokens.length && tokens[k]!.kind === "hex"; k++, g++)
          if (valid && g <= to) out.set(g, units(tokens[k]!.text));
      } else if (dst?.kind === "hex" && valid) {
        const base = units(dst.text);
        for (let g = from; g <= to; g++)
          out.set(g, [...base.slice(0, -1), base[base.length - 1]! + (g - from)]);
      }
      if (budget < 0) break;
    }
  }
  return out;
}

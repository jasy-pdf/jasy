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

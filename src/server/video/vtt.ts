/**
 * WebVTT captions to plain text: no header, cue numbers, timestamps, styling tags or the duplicated
 * "rolling" lines YouTube's automatic captions repeat from cue to cue.
 */
export function vttToText(vtt: string): string {
  const lines: string[] = [];
  let last = "";
  for (const block of vtt.replace(/\r/g, "").split(/\n{2,}/)) {
    const rows = block.split("\n");
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(rows[0] ?? "")) continue;
    const timing = rows.findIndex((r) => r.includes("-->"));
    if (timing === -1) continue;
    for (const raw of rows.slice(timing + 1)) {
      const text = raw
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, " ")
        .trim();
      if (!text || text === last || /^\[[^\]]*\]$/.test(text)) continue;
      // Rolling captions often repeat the previous line as the start of the next one.
      if (last && text.startsWith(last)) {
        const rest = text.slice(last.length).trim();
        if (rest) lines.push(rest);
      } else {
        lines.push(text);
      }
      last = text;
    }
  }
  return lines.join(" ").replace(/\s{2,}/g, " ").trim();
}

/** Splits a long transcript into chunks of about `size` characters, on sentence or word boundaries. */
export function chunkText(text: string, size: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > size) {
    const window = rest.slice(0, size);
    let cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
    if (cut < size * 0.5) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = size - 1;
    chunks.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

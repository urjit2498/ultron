// Splits a streaming reply into speakable chunks so speech can start before the reply finishes.

const MIN_CHARS = 24; // avoid tiny fragments like "Sure." becoming their own request
const MAX_CHARS = 400; // force a break in very long run-on text

export class SentenceChunker {
  private buffer = "";

  /** Adds streamed text; returns any chunks that are complete. */
  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const cut = this.findBreak();
      if (cut < 0) break;
      const chunk = clean(this.buffer.slice(0, cut));
      this.buffer = this.buffer.slice(cut);
      if (chunk) out.push(chunk);
    }
    return out;
  }

  /** Returns whatever is left once the reply is complete. */
  flush(): string[] {
    const rest = clean(this.buffer);
    this.buffer = "";
    return rest ? [rest] : [];
  }

  private findBreak(): number {
    const re = /[.!?…]+["')\]]*\s+|\n+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(this.buffer))) {
      const end = match.index + match[0].length;
      if (end >= MIN_CHARS || match[0].includes("\n")) return end;
    }
    if (this.buffer.length > MAX_CHARS) {
      const space = this.buffer.lastIndexOf(" ", MAX_CHARS);
      return space > 0 ? space + 1 : MAX_CHARS;
    }
    return -1;
  }
}

/** Strips markdown that would be read aloud literally. */
export function clean(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_#>]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

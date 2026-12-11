// Some local models write reasoning or tool calls inline in the reply text:
//   <think>…</think>            (Qwen, DeepSeek and others: must never reach the owner or the voice)
//   <tool_call>{"name":…}</tool_call>   (some Qwen builds, instead of the structured tool_calls field)
// This splits a streamed reply into visible text and those blocks, across chunk boundaries.

const TAGS = ["think", "tool_call"] as const;
type Tag = (typeof TAGS)[number];

export type TagOutput = { text: string; toolCalls: string[] };

export class InlineTagFilter {
  private buffer = "";
  private inside: Tag | null = null;
  private captured = "";

  /** Feeds a chunk; returns the text that is safe to show and any completed inline tool-call bodies. */
  push(chunk: string): TagOutput {
    this.buffer += chunk;
    return this.drain(false);
  }

  /** Flushes at the end of the stream. An unclosed <think> is dropped; an unclosed <tool_call> is attempted. */
  end(): TagOutput {
    const out = this.drain(true);
    if (this.inside === "tool_call" && this.captured.trim()) out.toolCalls.push(this.captured);
    this.inside = null;
    this.captured = "";
    return out;
  }

  private drain(final: boolean): TagOutput {
    const out: TagOutput = { text: "", toolCalls: [] };
    for (;;) {
      if (this.inside) {
        const close = `</${this.inside}>`;
        const at = this.buffer.indexOf(close);
        if (at === -1) {
          // Keep a possible partial closing tag in the buffer.
          const keep = final ? 0 : partialSuffix(this.buffer, [close]);
          this.captured += this.buffer.slice(0, this.buffer.length - keep);
          this.buffer = this.buffer.slice(this.buffer.length - keep);
          return out;
        }
        this.captured += this.buffer.slice(0, at);
        if (this.inside === "tool_call") out.toolCalls.push(this.captured);
        this.buffer = this.buffer.slice(at + close.length);
        this.inside = null;
        this.captured = "";
        continue;
      }
      let first: { at: number; tag: Tag } | null = null;
      for (const tag of TAGS) {
        const at = this.buffer.indexOf(`<${tag}>`);
        if (at !== -1 && (!first || at < first.at)) first = { at, tag };
      }
      if (!first) {
        const keep = final ? 0 : partialSuffix(this.buffer, TAGS.map((t) => `<${t}>`));
        out.text += this.buffer.slice(0, this.buffer.length - keep);
        this.buffer = this.buffer.slice(this.buffer.length - keep);
        return out;
      }
      out.text += this.buffer.slice(0, first.at);
      this.buffer = this.buffer.slice(first.at + first.tag.length + 2);
      this.inside = first.tag;
    }
  }
}

/** Length of the longest suffix of `text` that is a proper prefix of one of `tokens`. */
function partialSuffix(text: string, tokens: string[]): number {
  let best = 0;
  for (const token of tokens) {
    for (let n = Math.min(token.length - 1, text.length); n > best; n--) {
      if (text.endsWith(token.slice(0, n))) {
        best = n;
        break;
      }
    }
  }
  return best;
}

/** Removes inline blocks from a complete reply. */
export function splitInlineTags(text: string): TagOutput {
  const filter = new InlineTagFilter();
  const a = filter.push(text);
  const b = filter.end();
  return { text: a.text + b.text, toolCalls: [...a.toolCalls, ...b.toolCalls] };
}

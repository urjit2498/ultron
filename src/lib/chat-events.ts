// Shared between the server (producer) and the client (consumer). Types and pure helpers only.

export type ChatEvent =
  | { type: "conversation"; id: string }
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; status: "ran" | "failed" | "refused"; description?: string }
  /** A write action is waiting for the owner. Approve or reject via /api/approvals/:id. */
  | { type: "approval"; id: string; tool: string; description: string }
  /** A skill started (by its trigger phrase or chosen by the model). */
  | { type: "skill"; name: string }
  | { type: "error"; message: string }
  | { type: "done" };

/** Splits an NDJSON byte stream into events, tolerating chunks that cut lines in half. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as ChatEvent;
      if (done) break;
    }
    if (buffer.trim()) yield JSON.parse(buffer) as ChatEvent;
  } finally {
    reader.releaseLock();
  }
}

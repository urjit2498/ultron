import { describe, expect, it } from "vitest";
import { readEvents, type ChatEvent } from "./chat-events";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const events: ChatEvent[] = [];
  for await (const event of readEvents(stream)) events.push(event);
  return events;
}

describe("readEvents", () => {
  it("parses events split across chunk boundaries", async () => {
    const events = await collect(streamOf(['{"type":"conversation","id":"c1"}\n{"type":"te', 'xt","delta":"hé"}\n', '{"type":"done"}']));
    expect(events).toEqual([{ type: "conversation", id: "c1" }, { type: "text", delta: "hé" }, { type: "done" }]);
  });

  it("ignores blank lines", async () => {
    expect(await collect(streamOf(['\n\n{"type":"done"}\n\n']))).toEqual([{ type: "done" }]);
  });
});

import { describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "../types";
import { createOpenAICompatibleProvider, embeddingInput, LocalModelError, parseToolCall, toOpenAIMessages, type OpenAICompatibleConfig } from "./adapter";
import { InlineTagFilter, splitInlineTags } from "./tags";

const config: OpenAICompatibleConfig = { baseUrl: "http://127.0.0.1:11434/v1", chatModel: "gemma4:e4b", embeddingModel: "embeddinggemma", embeddingDimensions: 3 };

type FetchMock = ReturnType<typeof vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>>;

function fetchSequence(...responses: (Response | Error | (() => Response | Error))[]): FetchMock {
  const queue = [...responses];
  return vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error("unexpected fetch");
    const value = typeof next === "function" ? next() : next;
    if (value instanceof Error) throw value;
    return value;
  });
}

/** An SSE response from OpenAI-style chunks; `done: false` omits the closing [DONE]. */
function sse(chunks: object[], { done = true, split = false } = {}): Response {
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : "");
  const encoder = new TextEncoder();
  // `split` cuts the bytes at awkward places to prove lines are reassembled.
  const parts = split ? text.match(/[\s\S]{1,7}/g)! : [text];
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const p of parts) controller.enqueue(encoder.encode(p));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

const delta = (d: object) => ({ choices: [{ delta: d }] });

async function collect(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const bodyOf = (fetch: FetchMock, call = 0) => JSON.parse(fetch.mock.calls[call]![1]!.body as string);

describe("message mapping", () => {
  it("maps ULTRON messages and tools to the OpenAI shape", () => {
    expect(
      toOpenAIMessages("be brief", [
        { role: "user", content: "time?" },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "get_time", args: { tz: "UTC" }, providerData: { thoughtSignature: "x" } }] },
        { role: "tool", toolCallId: "c1", name: "get_time", result: { now: "08:00" } },
        { role: "assistant", content: "It's 8." },
      ]),
    ).toEqual([
      { role: "system", content: "be brief" },
      { role: "user", content: "time?" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_time", arguments: '{"tz":"UTC"}' } }] },
      { role: "tool", tool_call_id: "c1", name: "get_time", content: '{"now":"08:00"}' },
      { role: "assistant", content: "It's 8." },
    ]);
  });

  it("turns invalid tool arguments into {} with a warning", () => {
    const warn = vi.fn();
    expect(parseToolCall({ id: "a", function: { name: "t", arguments: "{oops" } }, warn)).toEqual({ id: "a", name: "t", args: {} });
    expect(warn).toHaveBeenCalledOnce();
    expect(parseToolCall({ function: { arguments: "{}" } })).toBeNull();
  });

  it("prefixes embedding inputs for models trained with task prefixes", () => {
    expect(embeddingInput("embeddinggemma:latest", "tea", "query")).toBe("task: search result | query: tea");
    expect(embeddingInput("embeddinggemma", "tea", "document")).toBe("title: none | text: tea");
    expect(embeddingInput("nomic-embed-text", "tea", "query")).toBe("search_query: tea");
    expect(embeddingInput("bge-m3", "tea", "query")).toBe("tea");
  });
});

describe("inline tags", () => {
  it("hides <think> blocks even when tags are split across chunks", () => {
    const filter = new InlineTagFilter();
    const parts = ["Hi <th", "ink>secret plan</thi", "nk>there", " friend <", "b>"];
    const text = parts.map((p) => filter.push(p).text).join("") + filter.end().text;
    expect(text).toBe("Hi there friend <b>");
  });

  it("extracts inline <tool_call> blocks", () => {
    expect(splitInlineTags('Sure.<tool_call>{"name":"x","arguments":{"a":1}}</tool_call>')).toEqual({ text: "Sure.", toolCalls: ['{"name":"x","arguments":{"a":1}}'] });
  });

  it("drops an unclosed <think> at the end", () => {
    expect(splitInlineTags("Answer<think>never shown").text).toBe("Answer");
  });
});

describe("stream()", () => {
  it("streams text and assembles tool-call fragments across chunks", async () => {
    const fetch = fetchSequence(
      sse(
        [
          delta({ role: "assistant", content: "Let me check" }),
          delta({ content: "." }),
          delta({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "calendar_list_events", arguments: '{"fr' } }] }),
          delta({ tool_calls: [{ index: 0, function: { arguments: 'om":"today"}' } }] }),
          delta({ tool_calls: [{ index: 1, id: "c2", function: { name: "get_current_datetime", arguments: "{}" } }] }),
          { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
        ],
        { split: true },
      ),
    );
    const provider = createOpenAICompatibleProvider(config, fetch);
    const events = await collect(provider.stream({ system: "s", messages: [{ role: "user", content: "agenda?" }], tools: [{ name: "calendar_list_events", description: "d", parameters: { type: "object", properties: {} } }] }));

    expect(events).toEqual([
      { type: "text", delta: "Let me check" },
      { type: "text", delta: "." },
      { type: "tool-call", call: { id: "c1", name: "calendar_list_events", args: { from: "today" } } },
      { type: "tool-call", call: { id: "c2", name: "get_current_datetime", args: {} } },
      { type: "done" },
    ]);
    const body = bodyOf(fetch);
    expect(String(fetch.mock.calls[0]![0])).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(body).toMatchObject({ model: "gemma4:e4b", stream: true, tools: [{ type: "function", function: { name: "calendar_list_events" } }] });
  });

  it("never streams reasoning text and parses inline tool calls", async () => {
    const fetch = fetchSequence(
      sse(
        [delta({ reasoning: "hidden reasoning field" }), delta({ content: "<think>plan</think>Okay" }), delta({ content: '<tool_call>{"name":"t","arguments":{"q":"x"}}</tool_call>' })],
        { done: false },
      ),
    );
    const events = await collect(createOpenAICompatibleProvider(config, fetch).stream({ messages: [{ role: "user", content: "hi" }] }));
    expect(events.filter((e) => e.type === "text")).toEqual([{ type: "text", delta: "Okay" }]);
    expect(events.find((e) => e.type === "tool-call")).toMatchObject({ call: { name: "t", args: { q: "x" } } });
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("falls back to the second model once on 503", async () => {
    const fetch = fetchSequence(Response.json({ error: { message: "busy" } }, { status: 503 }), sse([delta({ content: "ok" })]));
    const events = await collect(createOpenAICompatibleProvider({ ...config, fallbackChatModel: "qwen3.8:8b" }, fetch).stream({ messages: [{ role: "user", content: "hi" }] }));
    expect(events[0]).toEqual({ type: "text", delta: "ok" });
    expect(bodyOf(fetch, 1).model).toBe("qwen3.8:8b");
  });

  it("explains a server that isn't running, without a stack trace", async () => {
    const fetch = fetchSequence(new TypeError("fetch failed"));
    const error = await collect(createOpenAICompatibleProvider(config, fetch).stream({ messages: [{ role: "user", content: "hi" }] })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LocalModelError);
    expect((error as Error).message).toBe("The local model server isn't running at 127.0.0.1:11434. Start Ollama (or your model server) and try again.");
  });

  it("names the model when it can't call tools", async () => {
    const fetch = fetchSequence(Response.json({ error: { message: "registry.ollama.ai/library/tiny does not support tools" } }, { status: 400 }));
    const error = await createOpenAICompatibleProvider(config, fetch)
      .generate({ messages: [{ role: "user", content: "hi" }] })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "no_tools" });
    expect((error as Error).message).toContain("gemma4:e4b");
  });

  it("stops reading when the caller aborts", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(delta({ content: "partial" }))}\n\n`));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetch = fetchSequence(new Response(body));
    const events: StreamEvent[] = [];
    for await (const e of createOpenAICompatibleProvider(config, fetch).stream({ messages: [{ role: "user", content: "hi" }], signal: controller.signal })) {
      events.push(e);
      controller.abort();
    }
    expect(events).toEqual([{ type: "text", delta: "partial" }]);
    expect(cancelled).toBe(true);
  });
});

describe("generate()", () => {
  const schema = { type: "object", properties: { memories: { type: "array" } }, required: ["memories"] };

  it("asks for json_schema output and returns valid JSON", async () => {
    const fetch = fetchSequence(Response.json({ choices: [{ message: { content: '{"memories":[]}' } }] }));
    const result = await createOpenAICompatibleProvider(config, fetch).generate({ messages: [{ role: "user", content: "x" }], responseJsonSchema: schema });
    expect(result.text).toBe('{"memories":[]}');
    expect(bodyOf(fetch).response_format).toEqual({ type: "json_schema", json_schema: { name: "response", schema, strict: true } });
  });

  it("retries once with the schema in the prompt when the first reply isn't JSON", async () => {
    const fetch = fetchSequence(
      Response.json({ choices: [{ message: { content: "Sure! Here you go." } }] }),
      Response.json({ choices: [{ message: { content: '```json\n{"memories":[]}\n```' } }] }),
    );
    const result = await createOpenAICompatibleProvider(config, fetch).generate({ system: "sys", messages: [{ role: "user", content: "x" }], responseJsonSchema: schema });
    expect(result.text).toBe('{"memories":[]}');
    const retry = bodyOf(fetch, 1);
    expect(retry.response_format).toEqual({ type: "json_object" });
    expect(retry.messages[0].content).toContain('"memories"');
  });

  it("throws a typed error after the retry also fails", async () => {
    const fetch = fetchSequence(Response.json({ choices: [{ message: { content: "no" } }] }), Response.json({ choices: [{ message: { content: "still no" } }] }));
    await expect(createOpenAICompatibleProvider(config, fetch).generate({ messages: [{ role: "user", content: "x" }], responseJsonSchema: schema })).rejects.toMatchObject({ kind: "bad_json" });
  });

  it("handles empty choices and returns structured tool calls", async () => {
    const empty = await createOpenAICompatibleProvider(config, fetchSequence(Response.json({ choices: [] }))).generate({ messages: [{ role: "user", content: "x" }] });
    expect(empty).toEqual({ text: "", toolCalls: [] });
    const withCall = await createOpenAICompatibleProvider(
      config,
      fetchSequence(Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: "c9", type: "function", function: { name: "t", arguments: '{"a":2}' } }] } }] })),
    ).generate({ messages: [{ role: "user", content: "x" }] });
    expect(withCall.toolCalls).toEqual([{ id: "c9", name: "t", args: { a: 2 } }]);
  });

  it("sends the optional key as a bearer token", async () => {
    const fetch = fetchSequence(Response.json({ choices: [{ message: { content: "hi" } }] }));
    await createOpenAICompatibleProvider({ ...config, apiKey: "local-secret" }, fetch).generate({ messages: [{ role: "user", content: "x" }] });
    expect((fetch.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBe("Bearer local-secret");
  });
});

describe("embed()", () => {
  it("embeds in batches with task prefixes and keeps the order", async () => {
    const texts = Array.from({ length: 33 }, (_, i) => `t${i}`);
    const fetch = fetchSequence(
      () => Response.json({ data: Array.from({ length: 32 }, (_, i) => ({ index: 31 - i, embedding: [31 - i, 0, 0] })) }),
      () => Response.json({ data: [{ index: 0, embedding: [32, 0, 0] }] }),
    );
    const vectors = await createOpenAICompatibleProvider(config, fetch).embed(texts, "query");
    expect(vectors.map((v) => v[0])).toEqual(texts.map((_, i) => i));
    expect(bodyOf(fetch).input[0]).toBe("task: search result | query: t0");
    expect(String(fetch.mock.calls[0]![0])).toBe("http://127.0.0.1:11434/v1/embeddings");
  });

  it("refuses vectors of the wrong width, naming the model", async () => {
    const fetch = fetchSequence(Response.json({ data: [{ index: 0, embedding: [1, 2] }] }));
    await expect(createOpenAICompatibleProvider(config, fetch).embed(["x"])).rejects.toThrow(/embeddinggemma returns 2 dimensions but the database stores 3/);
  });
});

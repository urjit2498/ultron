import type { GenerateContentParameters, GenerateContentResponse } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { createGeminiProvider, toGeminiContents, type GeminiModels } from "./adapter";

const response = (parts: object[], functionCalls?: object[]) =>
  ({ candidates: [{ content: { role: "model", parts } }], functionCalls }) as unknown as GenerateContentResponse;

function fakeModels(overrides: Partial<GeminiModels> = {}): GeminiModels {
  return {
    generateContent: vi.fn(async () => response([{ text: "hello" }])),
    generateContentStream: vi.fn(async () =>
      (async function* () {
        yield response([{ text: "Hel" }]);
        yield response([{ thought: true, text: "internal reasoning" }, { text: "lo" }]);
        yield response([{ functionCall: { id: "c1", name: "get_current_datetime", args: { timeZone: "UTC" } }, thoughtSignature: "sig-1" }]);
      })(),
    ),
    embedContent: vi.fn(async () => ({ embeddings: [{ values: [0.1, 0.2] }, { values: [0.3, 0.4] }] })),
    ...overrides,
  } as GeminiModels;
}

describe("toGeminiContents", () => {
  it("maps ULTRON messages to Gemini contents", () => {
    expect(
      toGeminiContents([
        { role: "user", content: "time?" },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "t", args: { a: 1 }, providerData: { thoughtSignature: "sig-1" } }] },
        { role: "tool", toolCallId: "c1", name: "t", result: { ok: true } },
        { role: "assistant", content: "done" },
      ]),
    ).toEqual([
      { role: "user", parts: [{ text: "time?" }] },
      { role: "model", parts: [{ functionCall: { id: "c1", name: "t", args: { a: 1 } }, thoughtSignature: "sig-1" }] },
      { role: "user", parts: [{ functionResponse: { id: "c1", name: "t", response: { result: { ok: true } } } }] },
      { role: "model", parts: [{ text: "done" }] },
    ]);
  });
});

describe("createGeminiProvider", () => {
  it("uses the configured model id and passes system prompt and tools", async () => {
    const models = fakeModels();
    const provider = createGeminiProvider(models, { chatModel: "configured-model" });
    await provider.generate({
      system: "be brief",
      messages: [{ role: "user", content: "hi" }],
      tools: [{ name: "t", description: "d", parameters: { type: "object", properties: {} } }],
    });
    const request = vi.mocked(models.generateContent).mock.calls[0]?.[0] as GenerateContentParameters;
    expect(request.model).toBe("configured-model");
    expect(request.config?.systemInstruction).toBe("be brief");
    expect(request.config?.tools).toEqual([{ functionDeclarations: [{ name: "t", description: "d", parametersJsonSchema: { type: "object", properties: {} } }] }]);
  });

  it("omits tools when none are offered", async () => {
    const models = fakeModels();
    await createGeminiProvider(models, { chatModel: "m" }).generate({ messages: [{ role: "user", content: "hi" }], tools: [] });
    const request = vi.mocked(models.generateContent).mock.calls[0]?.[0] as GenerateContentParameters;
    expect(request.config?.tools).toBeUndefined();
  });

  it("streams text deltas, skips thought parts, emits tool calls, then done", async () => {
    const provider = createGeminiProvider(fakeModels(), { chatModel: "m" });
    const events = [];
    for await (const event of provider.stream({ messages: [{ role: "user", content: "hi" }] })) events.push(event);
    expect(events).toEqual([
      { type: "text", delta: "Hel" },
      { type: "text", delta: "lo" },
      { type: "tool-call", call: { id: "c1", name: "get_current_datetime", args: { timeZone: "UTC" }, providerData: { thoughtSignature: "sig-1" } } },
      { type: "done" },
    ]);
  });

  it("embeds with the configured embedding model and checks the count", async () => {
    const models = fakeModels();
    const provider = createGeminiProvider(models, { chatModel: "m", embeddingModel: "embed-model" });
    expect(await provider.embed(["a", "b"])).toEqual([[0.1, 0.2], [0.3, 0.4]]);
    expect(vi.mocked(models.embedContent).mock.calls[0]?.[0]).toMatchObject({ model: "embed-model", contents: ["a", "b"] });
    await expect(provider.embed(["only one"])).rejects.toThrow(/Expected 1 embeddings/);
  });

  it("refuses to embed without a configured embedding model", async () => {
    await expect(createGeminiProvider(fakeModels(), { chatModel: "m" }).embed(["a"])).rejects.toThrow(/ULTRON_EMBEDDING_MODEL/);
  });
});

describe("Gemini grounded search", () => {
  it("returns the answer with web sources", async () => {
    const models = fakeModels({
      generateContent: vi.fn(async () =>
        ({
          candidates: [
            {
              content: { role: "model", parts: [{ text: "It's sunny in Ahmedabad." }] },
              groundingMetadata: { groundingChunks: [{ web: { uri: "https://weather.test/a", title: "Weather" } }, { retrievedContext: {} }] },
            },
          ],
        }) as unknown as GenerateContentResponse,
      ),
    });
    const result = await createGeminiProvider(models, { chatModel: "m" }).search!("weather in Ahmedabad");
    expect(result).toEqual({ answer: "It's sunny in Ahmedabad.", sources: [{ title: "Weather", url: "https://weather.test/a" }] });
    const request = vi.mocked(models.generateContent).mock.calls[0]?.[0] as GenerateContentParameters;
    expect(request.config?.tools).toEqual([{ googleSearch: {} }]);
  });

  it("explains that search needs a paid plan when the quota is zero", async () => {
    const models = fakeModels({ generateContent: vi.fn(async () => Promise.reject(Object.assign(new Error("quota"), { status: 429 }))) });
    expect(await createGeminiProvider(models, { chatModel: "m" }).search!("x")).toMatchObject({ error: "search_unavailable" });
  });
});

describe("fallback model", () => {
  it("retries once on the fallback when the main model is overloaded", async () => {
    const generateContent = vi.fn(async (req: GenerateContentParameters) => {
      if (req.model === "main") throw Object.assign(new Error("busy"), { status: 503 });
      return response([{ text: "from fallback" }]);
    });
    const provider = createGeminiProvider(fakeModels({ generateContent }), { chatModel: "main", fallbackChatModel: "backup" });
    expect((await provider.generate({ messages: [{ role: "user", content: "hi" }] })).text).toBe("from fallback");
    expect(generateContent.mock.calls.map((c) => c[0].model)).toEqual(["main", "backup"]);
  });

  it("does not retry other errors or when no fallback is set", async () => {
    const bad = vi.fn(async () => Promise.reject(Object.assign(new Error("bad request"), { status: 400 })));
    await expect(createGeminiProvider(fakeModels({ generateContent: bad }), { chatModel: "main", fallbackChatModel: "backup" }).generate({ messages: [] })).rejects.toThrow("bad request");
    expect(bad).toHaveBeenCalledTimes(1);
    const busy = vi.fn(async () => Promise.reject(Object.assign(new Error("busy"), { status: 503 })));
    await expect(createGeminiProvider(fakeModels({ generateContent: busy }), { chatModel: "main" }).generate({ messages: [] })).rejects.toThrow("busy");
  });
});

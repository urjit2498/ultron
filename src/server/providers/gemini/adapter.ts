import type { Content, GenerateContentParameters, GenerateContentResponse, GoogleGenAI, Part } from "@google/genai";
import type { ChatMessage, GenerateRequest, GenerateResult, ModelProvider, SearchResult, StreamEvent, ToolCall } from "../types";

/** The subset of the Gemini SDK this adapter uses; injectable for tests. */
export type GeminiModels = Pick<GoogleGenAI["models"], "generateContent" | "generateContentStream" | "embedContent">;

export type GeminiConfig = {
  chatModel: string;
  embeddingModel?: string;
  /** Output width for embeddings; must match the database column. */
  embeddingDimensions?: number;
};

export function toGeminiContents(messages: ChatMessage[]): Content[] {
  return messages.map((message): Content => {
    switch (message.role) {
      case "user":
        return { role: "user", parts: [{ text: message.content }] };
      case "assistant":
        return {
          role: "model",
          parts: [
            ...(message.content ? [{ text: message.content }] : []),
            ...(message.toolCalls ?? []).map(
              (call): Part => ({
                functionCall: { id: call.id, name: call.name, args: call.args },
                // Gemini 3 rejects a replayed function call without the signature it was issued with.
                ...(call.providerData?.thoughtSignature ? { thoughtSignature: call.providerData.thoughtSignature } : {}),
              }),
            ),
          ],
        };
      case "tool":
        return {
          role: "user",
          parts: [{ functionResponse: { id: message.toolCallId, name: message.name, response: { result: message.result } } }],
        };
    }
  });
}

function toRequest(model: string, request: GenerateRequest): GenerateContentParameters {
  return {
    model,
    contents: toGeminiContents(request.messages),
    config: {
      systemInstruction: request.system,
      abortSignal: request.signal,
      ...(request.responseJsonSchema ? { responseMimeType: "application/json", responseJsonSchema: request.responseJsonSchema } : {}),
      tools: request.tools?.length
        ? [{ functionDeclarations: request.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }]
        : undefined,
    },
  };
}

let fallbackIds = 0;

/** Reads function calls from the response parts (not `response.functionCalls`) to keep thought signatures. */
function toToolCalls(response: GenerateContentResponse): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    const call = part.functionCall;
    if (!call || typeof call.name !== "string") continue;
    calls.push({
      id: call.id ?? `call_${++fallbackIds}`,
      name: call.name,
      args: call.args ?? {},
      ...(part.thoughtSignature ? { providerData: { thoughtSignature: part.thoughtSignature } } : {}),
    });
  }
  return calls;
}

function textOf(response: GenerateContentResponse): string {
  return (
    response.candidates?.[0]?.content?.parts
      ?.map((part) => (part.thought ? "" : (part.text ?? "")))
      .join("") ?? ""
  );
}

export function createGeminiProvider(models: GeminiModels, config: GeminiConfig): ModelProvider {
  return {
    id: "gemini",

    async generate(request): Promise<GenerateResult> {
      const response = await models.generateContent(toRequest(config.chatModel, request));
      return { text: textOf(response), toolCalls: toToolCalls(response) };
    },

    async *stream(request): AsyncIterable<StreamEvent> {
      const chunks = await models.generateContentStream(toRequest(config.chatModel, request));
      for await (const chunk of chunks) {
        const text = textOf(chunk);
        if (text) yield { type: "text", delta: text };
        for (const call of toToolCalls(chunk)) yield { type: "tool-call", call };
      }
      yield { type: "done" };
    },

    async search(query): Promise<SearchResult> {
      // Grounding runs as its own request: built-in tools are kept separate from function calling.
      try {
        const response = await models.generateContent({
          model: config.chatModel,
          contents: [{ role: "user", parts: [{ text: `${query}

Answer in two or three plain sentences.` }] }],
          config: { tools: [{ googleSearch: {} }] },
        });
        const sources = (response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [])
          .map((chunk) => chunk.web)
          .filter((web): web is { uri: string; title?: string } => typeof web?.uri === "string")
          .slice(0, 5)
          .map((web) => ({ title: web.title ?? web.uri, url: web.uri }));
        return { answer: textOf(response), sources };
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 429 || status === 403) {
          return {
            error: "search_unavailable",
            hint: "Google Search grounding isn't available on this Gemini API key's plan. Turning on billing (paid tier) for the key's Google Cloud project enables it.",
          };
        }
        return { error: "search_failed", hint: "Web search failed; try again shortly." };
      }
    },

    async watchVideo(url, prompt, signal) {
      // Gemini reads public YouTube URLs directly, so no transcript is needed.
      const response = await models.generateContent({
        model: config.chatModel,
        contents: [{ role: "user", parts: [{ fileData: { fileUri: url } }, { text: prompt }] }],
        config: { abortSignal: signal },
      });
      return textOf(response);
    },

    async embed(texts, purpose = "document") {
      if (!config.embeddingModel) throw new Error("ULTRON_EMBEDDING_MODEL is not configured");
      if (texts.length === 0) return [];
      const response = await models.embedContent({
        model: config.embeddingModel,
        contents: texts,
        config: {
          taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
          ...(config.embeddingDimensions ? { outputDimensionality: config.embeddingDimensions } : {}),
        },
      });
      const vectors = response.embeddings?.map((e) => e.values ?? []) ?? [];
      if (vectors.length !== texts.length) throw new Error(`Expected ${texts.length} embeddings, got ${vectors.length}`);
      return vectors;
    },
  };
}

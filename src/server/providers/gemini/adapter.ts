import type { Content, GenerateContentParameters, GenerateContentResponse, GoogleGenAI, Part } from "@google/genai";
import type { ChatMessage, GenerateRequest, GenerateResult, ModelProvider, StreamEvent, ToolCall } from "../types";

/** The subset of the Gemini SDK this adapter uses; injectable for tests. */
export type GeminiModels = Pick<GoogleGenAI["models"], "generateContent" | "generateContentStream" | "embedContent">;

export type GeminiConfig = {
  chatModel: string;
  embeddingModel?: string;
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

    async embed(texts) {
      if (!config.embeddingModel) throw new Error("ULTRON_EMBEDDING_MODEL is not configured");
      if (texts.length === 0) return [];
      const response = await models.embedContent({ model: config.embeddingModel, contents: texts });
      const vectors = response.embeddings?.map((e) => e.values ?? []) ?? [];
      if (vectors.length !== texts.length) throw new Error(`Expected ${texts.length} embeddings, got ${vectors.length}`);
      return vectors;
    },
  };
}

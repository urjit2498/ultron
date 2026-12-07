import type { Content, FunctionCall, GenerateContentParameters, GenerateContentResponse, GoogleGenAI } from "@google/genai";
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
            ...(message.toolCalls ?? []).map((call) => ({ functionCall: { id: call.id, name: call.name, args: call.args } })),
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

function toToolCalls(calls: FunctionCall[] | undefined): ToolCall[] {
  return (calls ?? [])
    .filter((call): call is FunctionCall & { name: string } => typeof call.name === "string")
    .map((call) => ({ id: call.id ?? `call_${++fallbackIds}`, name: call.name, args: call.args ?? {} }));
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
      return { text: textOf(response), toolCalls: toToolCalls(response.functionCalls) };
    },

    async *stream(request): AsyncIterable<StreamEvent> {
      const chunks = await models.generateContentStream(toRequest(config.chatModel, request));
      for await (const chunk of chunks) {
        const text = textOf(chunk);
        if (text) yield { type: "text", delta: text };
        for (const call of toToolCalls(chunk.functionCalls)) yield { type: "tool-call", call };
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

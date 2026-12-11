// Any OpenAI-compatible chat server over plain fetch (no SDK): Ollama, llama.cpp's llama-server,
// LM Studio, vLLM. This is how ULTRON runs on a free, local model.

import type { ChatMessage, EmbedPurpose, GenerateRequest, GenerateResult, ModelProvider, StreamEvent, ToolCall } from "../types";
import { InlineTagFilter, splitInlineTags } from "./tags";

export type OpenAICompatibleConfig = {
  /** e.g. http://127.0.0.1:11434/v1 (Ollama). */
  baseUrl: string;
  /** Optional bearer token. Never logged or echoed in errors. */
  apiKey?: string;
  chatModel: string;
  /** Tried once when the main model fails to answer (server busy, timeout, missing model). */
  fallbackChatModel?: string;
  embeddingModel?: string;
  /** Every embedding must have exactly this width (the database column). */
  embeddingDimensions?: number;
  timeoutMs?: number;
};

/** A local model failure with a message that is safe to show the owner. */
export class LocalModelError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly kind: "unreachable" | "timeout" | "http" | "no_tools" | "bad_json" | "embedding",
  ) {
    super(message);
    this.name = "LocalModelError";
  }
}

type OpenAIToolCall = { id?: string; type?: "function"; function?: { name?: string; arguments?: string } };
type OpenAIMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export function toOpenAIMessages(system: string | undefined, messages: ChatMessage[]): OpenAIMessage[] {
  const out: OpenAIMessage[] = system ? [{ role: "system", content: system }] : [];
  for (const message of messages) {
    switch (message.role) {
      case "user":
        out.push({ role: "user", content: message.content });
        break;
      case "assistant":
        out.push({
          role: "assistant",
          content: message.content || null,
          ...(message.toolCalls?.length
            ? { tool_calls: message.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
            : {}),
        });
        break;
      case "tool":
        out.push({ role: "tool", tool_call_id: message.toolCallId, name: message.name, content: JSON.stringify(message.result ?? null) });
        break;
    }
  }
  return out;
}

let ids = 0;
const nextId = () => `call_local_${Date.now().toString(36)}_${++ids}`;

/** Parses a tool call's JSON-string arguments. Bad JSON becomes {} so the registry's validation rejects it cleanly. */
export function parseToolCall(raw: OpenAIToolCall, warn: (message: string) => void = () => undefined): ToolCall | null {
  const name = raw.function?.name;
  if (!name) return null;
  let args: Record<string, unknown> = {};
  const text = raw.function?.arguments ?? "";
  if (text.trim()) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
      else warn(`Tool call ${name} had non-object arguments`);
    } catch {
      warn(`Tool call ${name} had invalid JSON arguments`);
    }
  }
  return { id: raw.id || nextId(), name, args };
}

/** Parses a `<tool_call>{"name":…,"arguments":{…}}</tool_call>` body written inline by some models. */
export function parseInlineToolCall(body: string): ToolCall | null {
  try {
    const parsed = JSON.parse(body.trim()) as { name?: unknown; arguments?: unknown; parameters?: unknown };
    if (typeof parsed.name !== "string") return null;
    const args = parsed.arguments ?? parsed.parameters ?? {};
    return { id: nextId(), name: parsed.name, args: typeof args === "string" ? (JSON.parse(args) as Record<string, unknown>) : (args as Record<string, unknown>) };
  } catch {
    return null;
  }
}

/** Retrieval prefixes some open embedding models are trained with. Others get the text unchanged. */
export function embeddingInput(model: string, text: string, purpose: EmbedPurpose): string {
  const m = model.toLowerCase();
  if (m.includes("embeddinggemma")) return purpose === "query" ? `task: search result | query: ${text}` : `title: none | text: ${text}`;
  if (m.includes("nomic-embed")) return purpose === "query" ? `search_query: ${text}` : `search_document: ${text}`;
  return text;
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const EMBED_BATCH = 32;

export function createOpenAICompatibleProvider(config: OpenAICompatibleConfig, fetchImpl: typeof fetch = fetch, warn: (message: string) => void = console.warn): ModelProvider {
  const base = config.baseUrl.replace(/\/+$/, "");
  const host = (() => {
    try {
      return new URL(base).host;
    } catch {
      return base;
    }
  })();
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) };
  const timeoutMs = config.timeoutMs ?? 120_000;

  async function post(path: string, body: unknown, signal: AbortSignal | undefined, model: string): Promise<Response> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, { method: "POST", headers, body: JSON.stringify(body), signal: combined });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (timeout.aborted) throw new LocalModelError(`The local model (${model}) took longer than ${Math.round(timeoutMs / 1000)} s to answer.`, null, "timeout");
      throw new LocalModelError(`The local model server isn't running at ${host}. Start Ollama (or your model server) and try again.`, null, "unreachable");
    }
    if (!response.ok) {
      const detail = await errorDetail(response);
      if (response.status === 400 && /tool|function/i.test(detail) && /support/i.test(detail))
        throw new LocalModelError(`The model ${model} doesn't support tool calling. Pick a model tagged "tools" (for example gemma4 or qwen3.8).`, 400, "no_tools");
      if (response.status === 404 && /model/i.test(detail))
        throw new LocalModelError(`The model ${model} isn't installed on the local server. Run: ollama pull ${model}`, 404, "http");
      throw new LocalModelError(`The local model server returned ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`, response.status, "http");
    }
    return response;
  }

  /** Runs `call` on the main model, and once on the fallback when the main one can't answer. */
  async function withFallback<T>(call: (model: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    try {
      return await call(config.chatModel);
    } catch (error) {
      if (signal?.aborted || !config.fallbackChatModel || !(error instanceof LocalModelError)) throw error;
      const retry = error.kind === "timeout" || (error.status !== null && (RETRYABLE.has(error.status) || error.status === 404));
      if (!retry) throw error;
      return call(config.fallbackChatModel);
    }
  }

  function chatBody(model: string, request: GenerateRequest, stream: boolean, extra: Record<string, unknown> = {}, system = request.system) {
    return {
      model,
      stream,
      messages: toOpenAIMessages(system, request.messages),
      ...(request.tools?.length
        ? { tools: request.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) }
        : {}),
      ...extra,
    };
  }

  async function complete(model: string, request: GenerateRequest, extra?: Record<string, unknown>, system?: string): Promise<GenerateResult> {
    const response = await post("/chat/completions", chatBody(model, request, false, extra, system ?? request.system), request.signal, model);
    const body = (await response.json()) as { choices?: { message?: { content?: string | null; tool_calls?: OpenAIToolCall[] } }[] };
    const message = body.choices?.[0]?.message;
    const inline = splitInlineTags(message?.content ?? "");
    const toolCalls = [
      ...(message?.tool_calls ?? []).map((c) => parseToolCall(c, warn)),
      ...inline.toolCalls.map(parseInlineToolCall),
    ].filter((c): c is ToolCall => c !== null);
    return { text: inline.text.trim(), toolCalls };
  }

  return {
    id: "openai-compatible",

    async generate(request): Promise<GenerateResult> {
      if (!request.responseJsonSchema) return withFallback((model) => complete(model, request), request.signal);
      const schema = request.responseJsonSchema;
      return withFallback(async (model) => {
        const first = await complete(model, request, { response_format: { type: "json_schema", json_schema: { name: "response", schema, strict: true } } });
        if (isJson(first.text)) return first;
        // The server ignored response_format or the model drifted: retry once with the schema spelled out.
        const system = `${request.system ?? ""}\n\nReply with only a JSON value matching this JSON Schema, no prose and no code fences:\n${JSON.stringify(schema)}`.trim();
        const second = await complete(model, request, { response_format: { type: "json_object" } }, system);
        const text = stripFences(second.text);
        if (isJson(text)) return { ...second, text };
        throw new LocalModelError(`The model ${model} didn't return valid JSON.`, null, "bad_json");
      }, request.signal);
    },

    async *stream(request): AsyncIterable<StreamEvent> {
      // Failures arrive when the request opens, before any text, so falling back there is safe.
      const response = await withFallback((model) => post("/chat/completions", chatBody(model, request, true), request.signal, model), request.signal);
      if (!response.body) throw new LocalModelError("The local model server sent an empty response.", response.status, "http");

      const filter = new InlineTagFilter();
      const pending = new Map<number, OpenAIToolCall & { function: { name?: string; arguments: string } }>();
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      let buffer = "";
      let finished = false;

      const onAbort = () => void reader.cancel().catch(() => undefined);
      request.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        while (!finished) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline: number;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (data === "[DONE]") {
              finished = true;
              break;
            }
            let chunk: { choices?: { delta?: { content?: string | null; tool_calls?: (OpenAIToolCall & { index?: number })[] } }[] };
            try {
              chunk = JSON.parse(data);
            } catch {
              continue;
            }
            const delta = chunk.choices?.[0]?.delta;
            if (!delta) continue;
            // Reasoning fields (delta.reasoning / reasoning_content) are deliberately ignored.
            if (delta.content) {
              const out = filter.push(delta.content);
              if (out.text) yield { type: "text", delta: out.text };
              for (const body of out.toolCalls) {
                const call = parseInlineToolCall(body);
                if (call) yield { type: "tool-call", call };
              }
            }
            for (const part of delta.tool_calls ?? []) {
              const index = part.index ?? pending.size;
              const entry = pending.get(index) ?? { id: undefined, function: { name: undefined, arguments: "" } };
              if (part.id) entry.id = part.id;
              if (part.function?.name) entry.function.name = (entry.function.name ?? "") + part.function.name;
              if (part.function?.arguments) entry.function.arguments += part.function.arguments;
              pending.set(index, entry);
            }
          }
        }
      } finally {
        request.signal?.removeEventListener("abort", onAbort);
        if (!finished) await reader.cancel().catch(() => undefined);
      }
      if (request.signal?.aborted) return;

      // A stream that ends without [DONE] is treated as complete.
      const tail = filter.end();
      if (tail.text) yield { type: "text", delta: tail.text };
      for (const body of tail.toolCalls) {
        const call = parseInlineToolCall(body);
        if (call) yield { type: "tool-call", call };
      }
      for (const index of [...pending.keys()].sort((a, b) => a - b)) {
        const call = parseToolCall(pending.get(index)!, warn);
        if (call) yield { type: "tool-call", call };
      }
      yield { type: "done" };
    },

    async embed(texts, purpose = "document") {
      const model = config.embeddingModel;
      if (!model) throw new Error("ULTRON_EMBEDDING_MODEL is not configured");
      if (texts.length === 0) return [];
      const vectors: number[][] = [];
      for (let i = 0; i < texts.length; i += EMBED_BATCH) {
        const batch = texts.slice(i, i + EMBED_BATCH).map((t) => embeddingInput(model, t, purpose));
        const response = await post("/embeddings", { model, input: batch }, undefined, model);
        const body = (await response.json()) as { data?: { index?: number; embedding?: number[] }[] };
        const data = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        vectors.push(...data.map((d) => d.embedding ?? []));
      }
      if (vectors.length !== texts.length) throw new LocalModelError(`Expected ${texts.length} embeddings, got ${vectors.length}`, null, "embedding");
      if (config.embeddingDimensions) {
        const wrong = vectors.find((v) => v.length !== config.embeddingDimensions);
        if (wrong)
          throw new LocalModelError(
            `The embedding model ${model} returns ${wrong.length} dimensions but the database stores ${config.embeddingDimensions}. Use a ${config.embeddingDimensions}-dimension model such as embeddinggemma or nomic-embed-text.`,
            null,
            "embedding",
          );
      }
      return vectors;
    },
  };
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    try {
      const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      if (typeof body.error === "string") return body.error;
      return body.error?.message ?? body.message ?? "";
    } catch {
      return text.slice(0, 200);
    }
  } catch {
    return "";
  }
}

function isJson(text: string): boolean {
  if (!text.trim()) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function stripFences(text: string): string {
  return text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
}

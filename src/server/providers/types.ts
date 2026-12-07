// ULTRON's own model types. Nothing outside src/server/providers/<vendor>/ sees a vendor type.

export type ToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Opaque provider data that must be echoed back with the call (e.g. Gemini thought signatures). */
  providerData?: Record<string, string>;
};

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; result: unknown };

/** JSON Schema (subset) describing a tool's arguments, as sent to the model. */
export type JsonSchema = {
  type: "object";
  properties: Record<string, { type: "string" | "number" | "integer" | "boolean"; description?: string; enum?: string[] }>;
  required?: string[];
};

export type ToolDefinition = {
  name: string;
  description: string;
  parameters: JsonSchema;
};

export type GenerateRequest = {
  system?: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  signal?: AbortSignal;
};

export type GenerateResult = {
  text: string;
  toolCalls: ToolCall[];
};

export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool-call"; call: ToolCall }
  | { type: "done" };

export type SearchResult =
  | { answer: string; sources: { title: string; url: string }[] }
  | { error: "search_unavailable" | "search_failed"; hint: string };

export interface ModelProvider {
  readonly id: string;
  generate(request: GenerateRequest): Promise<GenerateResult>;
  stream(request: GenerateRequest): AsyncIterable<StreamEvent>;
  embed(texts: string[]): Promise<number[][]>;
  /** A short answer grounded in live web results, when the provider supports it. */
  search?(query: string): Promise<SearchResult>;
}

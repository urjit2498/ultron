// The full brain tool loop running on the local (OpenAI-compatible) adapter, with a fake model server.
import { describe, expect, it, vi } from "vitest";
import { createOpenAICompatibleProvider } from "@/server/providers/openai-compatible/adapter";
import { currentDateTimeTool } from "@/server/tools/builtin/current-datetime";
import { ToolRegistry } from "@/server/tools/registry";
import { runChatTurn, type ChatEvent } from "./chat";
import type { ConversationStore, StoredMessage } from "./store";

function store(): ConversationStore {
  const rows = new Map<string, StoredMessage[]>();
  return {
    async createConversation() {
      rows.set("c", []);
      return "c";
    },
    async conversationExists(id) {
      return rows.has(id);
    },
    async appendMessage(id, role, content) {
      rows.get(id)?.push({ id: String(Math.random()), role, content, createdAt: new Date() });
    },
    async recentMessages(id, limit) {
      return (rows.get(id) ?? []).slice(-limit);
    },
  };
}

const sse = (chunks: object[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n");

describe("brain on a local model", () => {
  it("calls a tool, sends the result back in OpenAI form, and streams the answer", async () => {
    const fetch = vi
      .fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "get_current_datetime", arguments: "{}" } }] } }] }]))
      .mockResolvedValueOnce(sse([{ choices: [{ delta: { content: "It's 1:30 PM." } }] }]));
    const provider = createOpenAICompatibleProvider({ baseUrl: "http://127.0.0.1:11434/v1", chatModel: "gemma4:e4b" }, fetch);
    const registry = new ToolRegistry().register(currentDateTimeTool(() => new Date("2026-12-07T08:00:00Z")));

    const events: ChatEvent[] = [];
    for await (const e of runChatTurn({ provider, registry, store: store(), audit: async () => undefined }, { message: "what time is it?" })) events.push(e);

    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).toBe("It's 1:30 PM.");
    const second = JSON.parse(fetch.mock.calls[1]![1]!.body as string) as { messages: { role: string; tool_call_id?: string; tool_calls?: unknown[] }[] };
    const roles = second.messages.map((m) => m.role);
    expect(roles.slice(-3)).toEqual(["user", "assistant", "tool"]);
    expect(second.messages.at(-1)?.tool_call_id).toBe("t1");
    expect(second.messages.at(-2)?.tool_calls).toHaveLength(1);
  });
});

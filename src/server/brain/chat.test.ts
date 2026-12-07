import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AuditEntry } from "@/server/audit/log";
import type { GenerateRequest, ModelProvider, StreamEvent } from "@/server/providers/types";
import { currentDateTimeTool } from "@/server/tools/builtin/current-datetime";
import { ToolRegistry } from "@/server/tools/registry";
import { ConversationNotFoundError, runChatTurn, type BrainDeps, type ChatEvent } from "./chat";
import type { ConversationStore, StoredMessage } from "./store";

function memoryStore(): ConversationStore & { rows: Map<string, StoredMessage[]>; modes: string[] } {
  const rows = new Map<string, StoredMessage[]>();
  const modes: string[] = [];
  let n = 0;
  return {
    rows,
    modes,
    async createConversation() {
      const id = `conv-${++n}`;
      rows.set(id, []);
      return id;
    },
    async conversationExists(id) {
      return rows.has(id);
    },
    async appendMessage(id, role, content, inputMode) {
      modes.push(inputMode);
      rows.get(id)?.push({ id: `m-${++n}`, role, content, createdAt: new Date() });
    },
    async recentMessages(id, limit) {
      return (rows.get(id) ?? []).slice(-limit);
    },
  };
}

/** A provider that plays back one scripted list of events per call. */
function scriptedProvider(script: StreamEvent[][]): ModelProvider & { requests: GenerateRequest[] } {
  const requests: GenerateRequest[] = [];
  return {
    id: "fake",
    requests,
    async generate() {
      throw new Error("not used");
    },
    async *stream(request) {
      requests.push(structuredClone({ ...request, signal: undefined }));
      const events = script[requests.length - 1];
      if (!events) throw new Error("unexpected extra model call");
      for (const event of events) yield event;
    },
    async embed() {
      return [];
    },
  };
}

function setup(script: StreamEvent[][], registry = new ToolRegistry().register(currentDateTimeTool(() => new Date("2026-12-07T08:00:00Z")))) {
  const audits: AuditEntry[] = [];
  const deps: BrainDeps = {
    provider: scriptedProvider(script),
    registry,
    store: memoryStore(),
    audit: async (entry) => void audits.push(entry),
  };
  return { deps, audits, provider: deps.provider as ReturnType<typeof scriptedProvider>, store: deps.store as ReturnType<typeof memoryStore> };
}

async function collect(gen: AsyncGenerator<ChatEvent>) {
  const events: ChatEvent[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

describe("runChatTurn", () => {
  it("creates a conversation, streams text and persists both messages", async () => {
    const { deps, store, audits } = setup([[{ type: "text", delta: "Hi " }, { type: "text", delta: "there" }, { type: "done" }]]);
    const events = await collect(runChatTurn(deps, { message: "hello" }));

    expect(events).toEqual([
      { type: "conversation", id: "conv-1" },
      { type: "text", delta: "Hi " },
      { type: "text", delta: "there" },
      { type: "done" },
    ]);
    expect(store.rows.get("conv-1")?.map((m) => [m.role, m.content])).toEqual([
      ["user", "hello"],
      ["assistant", "Hi there"],
    ]);
    expect(audits).toEqual([{ actor: "assistant", action: "chat.turn", outcome: "success" }]);
  });

  it("records spoken turns and asks for a short, speakable reply", async () => {
    const { deps, provider, store } = setup([[{ type: "text", delta: "Eight thirty." }]]);
    await collect(runChatTurn(deps, { message: "time?", inputMode: "voice" }));
    expect(provider.requests[0]?.system).toMatch(/read aloud/);
    expect(store.modes).toEqual(["voice", "voice"]);
  });

  it("uses the text prompt for typed turns", async () => {
    const { deps, provider, store } = setup([[{ type: "text", delta: "Hi" }]]);
    await collect(runChatTurn(deps, { message: "hi" }));
    expect(provider.requests[0]?.system).not.toMatch(/read aloud/);
    expect(store.modes).toEqual(["text", "text"]);
  });

  it("continues an existing conversation with its history", async () => {
    const { deps, provider } = setup([[{ type: "text", delta: "one" }], [{ type: "text", delta: "two" }]]);
    await collect(runChatTurn(deps, { message: "first" }));
    await collect(runChatTurn(deps, { conversationId: "conv-1", message: "second" }));
    expect(provider.requests[1]?.messages).toEqual([
      { role: "user", content: "first" },
      { role: "assistant", content: "one" },
      { role: "user", content: "second" },
    ]);
  });

  it("throws for an unknown conversation id", async () => {
    const { deps } = setup([]);
    await expect(collect(runChatTurn(deps, { conversationId: "missing", message: "x" }))).rejects.toBeInstanceOf(ConversationNotFoundError);
  });

  it("offers only read tools, runs them, and feeds the result back", async () => {
    const registry = new ToolRegistry()
      .register(currentDateTimeTool(() => new Date("2026-12-07T08:00:00Z")))
      .register({
        name: "create_event",
        description: "creates",
        risk: "write",
        parameters: { type: "object", properties: {} },
        schema: z.object({}),
        describe: () => "Create an event",
        run: vi.fn(),
      });
    const { deps, provider, audits } = setup(
      [
        [{ type: "tool-call", call: { id: "c1", name: "get_current_datetime", args: {} } }, { type: "done" }],
        [{ type: "text", delta: "It is 08:00 UTC." }, { type: "done" }],
      ],
      registry,
    );

    const events = await collect(runChatTurn(deps, { message: "what time is it?" }));

    expect(provider.requests[0]?.tools?.map((t) => t.name)).toEqual(["get_current_datetime"]);
    expect(events).toContainEqual({ type: "tool", name: "get_current_datetime", status: "ran", description: "Read the current time (UTC)" });
    const toolMessage = provider.requests[1]?.messages.find((m) => m.role === "tool");
    expect(toolMessage).toMatchObject({ role: "tool", toolCallId: "c1", result: { iso: "2026-12-07T08:00:00.000Z" } });
    expect(audits.map((a) => [a.action, a.outcome])).toEqual([
      ["tool.call", "success"],
      ["chat.turn", "success"],
    ]);
  });

  it("never runs a write tool the model asks for, even if not offered", async () => {
    const run = vi.fn();
    const registry = new ToolRegistry().register({
      name: "create_event",
      description: "creates",
      risk: "write",
      parameters: { type: "object", properties: {} },
      schema: z.object({}),
      describe: () => "Create an event",
      run,
    });
    const { deps, audits } = setup(
      [[{ type: "tool-call", call: { id: "c1", name: "create_event", args: {} } }], [{ type: "text", delta: "I can't do that yet." }]],
      registry,
    );
    const events = await collect(runChatTurn(deps, { message: "book lunch" }));
    expect(run).not.toHaveBeenCalled();
    expect(events).toContainEqual({ type: "tool", name: "create_event", status: "refused", description: "Create an event" });
    expect(audits[0]).toMatchObject({ action: "tool.call", outcome: "denied" });
  });

  it("refuses unknown tools and reports tool failures without crashing", async () => {
    const registry = new ToolRegistry().register({
      name: "flaky",
      description: "fails",
      risk: "read",
      parameters: { type: "object", properties: {} },
      schema: z.object({}),
      describe: () => "Flaky read",
      run: async () => {
        throw new Error("boom");
      },
    });
    const { deps } = setup(
      [
        [
          { type: "tool-call", call: { id: "c1", name: "does_not_exist", args: {} } },
          { type: "tool-call", call: { id: "c2", name: "flaky", args: {} } },
        ],
        [{ type: "text", delta: "ok" }],
      ],
      registry,
    );
    const events = await collect(runChatTurn(deps, { message: "x" }));
    expect(events).toContainEqual({ type: "tool", name: "does_not_exist", status: "refused" });
    expect(events).toContainEqual({ type: "tool", name: "flaky", status: "failed", description: "Flaky read" });
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("stops offering tools after the round limit so the model must answer", async () => {
    const call: StreamEvent = { type: "tool-call", call: { id: "c", name: "get_current_datetime", args: {} } };
    const { deps, provider } = setup([[call], [call], [call], [{ type: "text", delta: "final" }]]);
    const events = await collect(runChatTurn(deps, { message: "loop" }));
    expect(provider.requests).toHaveLength(4);
    expect(provider.requests[3]?.tools).toEqual([]);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("saves partial text, audits the failure and emits a safe error when the model fails", async () => {
    const { deps, store, audits } = setup([]);
    deps.provider = {
      ...deps.provider,
      async *stream() {
        yield { type: "text", delta: "partial" };
        throw new Error("upstream 500");
      },
    };
    const events = await collect(runChatTurn(deps, { message: "x" }));
    expect(events.at(-1)).toEqual({ type: "error", message: "ULTRON couldn't reach the model. Try again." });
    expect(store.rows.get("conv-1")?.at(-1)).toMatchObject({ role: "assistant", content: "partial" });
    expect(audits).toEqual([{ actor: "assistant", action: "chat.turn", outcome: "failure", summary: "Error: upstream 500" }]);
  });
});

describe("tool context", () => {
  it("passes the turn's location to tools and tells the model it is shared", async () => {
    const seen: unknown[] = [];
    const registry = new ToolRegistry().register({
      name: "where",
      description: "location",
      risk: "read",
      parameters: { type: "object", properties: {} },
      schema: z.object({}),
      describe: () => "Read your current location",
      run: async (_args, context) => void seen.push(context),
    });
    const { deps, provider } = setup([[{ type: "tool-call", call: { id: "c1", name: "where", args: {} } }], [{ type: "text", delta: "ok" }]], registry);
    await collect(runChatTurn(deps, { message: "where am I", context: { location: { latitude: 23, longitude: 72.6 } } }));
    expect(seen).toEqual([{ location: { latitude: 23, longitude: 72.6 }, conversationId: "conv-1" }]);
    expect(provider.requests[0]?.system).toMatch(/location is shared/);
  });

  it("abandons a model call that stalls", async () => {
    const { deps } = setup([]);
    deps.roundTimeoutMs = 20;
    deps.provider = {
      ...deps.provider,
      async *stream(request) {
        await new Promise((_, reject) => request.signal?.addEventListener("abort", () => reject(request.signal?.reason)));
        yield { type: "done" };
      },
    };
    const events = await collect(runChatTurn(deps, { message: "hi" }));
    expect(events.at(-1)).toEqual({ type: "error", message: "The model is slow to respond right now. Try again." });
  });
});

describe("deadlines", () => {
  it("abandons a stream that ignores its abort signal", async () => {
    const { deps } = setup([]);
    deps.roundTimeoutMs = 30;
    deps.provider = {
      ...deps.provider,
      async *stream() {
        await new Promise(() => undefined); // never resolves, never checks the signal
        yield { type: "done" as const };
      },
    };
    const events = await collect(runChatTurn(deps, { message: "hi" }));
    expect(events.at(-1)).toEqual({ type: "error", message: "The model is slow to respond right now. Try again." });
  });

  it("answers without memory when memory lookup stalls", async () => {
    const { deps } = setup([[{ type: "text", delta: "hi" }]]);
    deps.memory = { contextFor: () => new Promise(() => undefined) };
    const started = Date.now();
    const events = await collect(runChatTurn(deps, { message: "hi" }));
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(Date.now() - started).toBeLessThan(6000);
  }, 8000);
});

describe("write tools with approvals", () => {
  const writeTool = (run = vi.fn()) => ({
    name: "calendar_create_event",
    description: "creates",
    risk: "write" as const,
    parameters: { type: "object" as const, properties: {} },
    schema: z.object({ title: z.string() }),
    describe: ({ title }: { title: string }) => `Add "${title}"`,
    run,
  });

  it("are offered, but create an approval instead of running", async () => {
    const run = vi.fn();
    const request = vi.fn(async () => ({ id: "ap1" }) as never);
    const { deps, provider } = setup(
      [[{ type: "tool-call", call: { id: "c1", name: "calendar_create_event", args: { title: "Lunch" } } }], [{ type: "text", delta: "Shall I add Lunch?" }]],
      new ToolRegistry().register(writeTool(run)),
    );
    deps.approvals = { request };
    const events = await collect(runChatTurn(deps, { message: "add lunch" }));
    expect(provider.requests[0]?.tools?.map((t) => t.name)).toContain("calendar_create_event");
    expect(run).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith({ tool: "calendar_create_event", args: { title: "Lunch" }, description: 'Add "Lunch"', conversationId: "conv-1" });
    expect(events).toContainEqual({ type: "approval", id: "ap1", tool: "calendar_create_event", description: 'Add "Lunch"' });
    expect(provider.requests[1]?.messages.find((m) => m.role === "tool")).toMatchObject({ result: { status: "awaiting_owner_approval" } });
  });

  it("are not offered without an approval flow", async () => {
    const { deps, provider } = setup([[{ type: "text", delta: "ok" }]], new ToolRegistry().register(writeTool()));
    await collect(runChatTurn(deps, { message: "hi" }));
    expect(provider.requests[0]?.tools).toEqual([]);
  });

  it("stop with the preflight error instead of asking", async () => {
    const request = vi.fn();
    const tool = { ...writeTool(), preflight: async () => ({ error: "calendar_write_permission_needed", hint: "Allow changes" }) };
    const { deps } = setup(
      [[{ type: "tool-call", call: { id: "c1", name: "calendar_create_event", args: { title: "Lunch" } } }], [{ type: "text", delta: "I need permission." }]],
      new ToolRegistry().register(tool),
    );
    deps.approvals = { request };
    const events = await collect(runChatTurn(deps, { message: "add lunch" }));
    expect(request).not.toHaveBeenCalled();
    expect(events).toContainEqual({ type: "tool", name: "calendar_create_event", status: "refused", description: 'Add "Lunch"' });
  });
});

describe("skills", () => {
  const readTool = (name: string) => ({
    name,
    description: name,
    risk: "read" as const,
    parameters: { type: "object" as const, properties: {} },
    schema: z.object({}),
    describe: () => name,
    run: vi.fn(async () => ({ ok: name })),
  });
  const writeTool = {
    name: "calendar_create_event",
    description: "creates",
    risk: "write" as const,
    parameters: { type: "object" as const, properties: {} },
    schema: z.object({}),
    describe: () => "Add an event",
    run: vi.fn(),
  };
  const skillList = [
    {
      id: "s1",
      name: "Prepare for my next meeting",
      description: "Meeting prep",
      instructions: "Find the meeting, then add a prep block.",
      triggers: ["prepare for my next meeting"],
      allowedTools: ["calendar_list_events", "calendar_create_event"],
      enabled: true,
      lastRunAt: null,
    },
  ];
  const registry = () => new ToolRegistry().register(readTool("calendar_list_events")).register(readTool("web_search")).register(writeTool);

  it("a trigger phrase starts the skill and narrows the tools to its own", async () => {
    const markRun = vi.fn(async () => undefined);
    const { deps, provider, audits } = setup([[{ type: "text", delta: "Your next meeting is at 3." }]], registry());
    deps.skills = { list: async () => skillList, markRun };
    deps.approvals = { request: vi.fn() };
    const events = await collect(runChatTurn(deps, { message: "Hey ULTRON, prepare for my next meeting" }));
    expect(events).toContainEqual({ type: "skill", name: "Prepare for my next meeting" });
    expect(provider.requests[0]?.tools?.map((t) => t.name).sort()).toEqual(["calendar_create_event", "calendar_list_events"]);
    expect(provider.requests[0]?.system).toContain("Find the meeting, then add a prep block.");
    expect(audits[0]).toMatchObject({ action: "skill.run", tool: "Prepare for my next meeting" });
    expect(markRun).toHaveBeenCalledWith("s1");
  });

  it("a skill can't use a tool outside its list, and its write tools still need approval", async () => {
    const request = vi.fn(async () => ({ id: "ap1" }) as never);
    const { deps } = setup(
      [
        [
          { type: "tool-call", call: { id: "c1", name: "web_search", args: {} } },
          { type: "tool-call", call: { id: "c2", name: "calendar_create_event", args: {} } },
        ],
        [{ type: "text", delta: "Shall I add the prep block?" }],
      ],
      registry(),
    );
    deps.skills = { list: async () => skillList, markRun: async () => undefined };
    deps.approvals = { request };
    const events = await collect(runChatTurn(deps, { message: "prepare for my next meeting" }));
    expect(events).toContainEqual({ type: "tool", name: "web_search", status: "refused" });
    expect(writeTool.run).not.toHaveBeenCalled();
    expect(events).toContainEqual(expect.objectContaining({ type: "approval", tool: "calendar_create_event" }));
  });

  it("the model can start a skill with start_skill, then only that skill's tools are offered", async () => {
    const { deps, provider } = setup(
      [[{ type: "tool-call", call: { id: "c1", name: "start_skill", args: { name: "Prepare for my next meeting" } } }], [{ type: "text", delta: "Starting meeting prep." }]],
      registry(),
    );
    deps.skills = { list: async () => skillList, markRun: async () => undefined };
    const events = await collect(runChatTurn(deps, { message: "help me get ready for what's next" }));
    expect(provider.requests[0]?.tools?.map((t) => t.name)).toContain("start_skill");
    expect(events).toContainEqual({ type: "skill", name: "Prepare for my next meeting" });
    expect(provider.requests[1]?.tools?.map((t) => t.name)).toEqual(["calendar_list_events"]);
  });

  it("disabled skills never start and aren't offered", async () => {
    const { deps, provider } = setup([[{ type: "text", delta: "ok" }]], registry());
    deps.skills = { list: async () => skillList.map((s) => ({ ...s, enabled: false })), markRun: async () => undefined };
    const events = await collect(runChatTurn(deps, { message: "prepare for my next meeting" }));
    expect(events.some((e) => e.type === "skill")).toBe(false);
    expect(provider.requests[0]?.tools?.map((t) => t.name)).not.toContain("start_skill");
  });
});

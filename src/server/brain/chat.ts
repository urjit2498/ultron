import type { AuditWriter } from "@/server/audit/log";
import type { ChatMessage, ModelProvider, ToolCall } from "@/server/providers/types";
import type { ToolContext, ToolRegistry } from "@/server/tools/registry";
import type { ChatEvent } from "@/lib/chat-events";
import type { ConversationStore, InputMode } from "./store";
import { systemPrompt } from "./system-prompt";

export type { ChatEvent };

/** What the brain needs from memory. Optional so the brain works (and tests run) without it. */
export type MemoryContext = {
  /** Profile, pinned and relevant memories formatted for the system prompt ("" when none). */
  contextFor(message: string): Promise<string>;
};

export type CompletedTurn = { conversationId: string; message: string; reply: string; inputMode: InputMode };

export type BrainDeps = {
  provider: ModelProvider;
  registry: ToolRegistry;
  store: ConversationStore;
  audit: AuditWriter;
  memory?: MemoryContext;
  /** Called after a successful turn (e.g. to suggest memories). Must not throw. */
  onTurnComplete?: (turn: CompletedTurn) => void;
  roundTimeoutMs?: number;
};

export type ChatTurnInput = {
  conversationId?: string;
  message: string;
  inputMode?: InputMode;
  /** Per-turn tool context (e.g. device location). Not stored. */
  context?: ToolContext;
  signal?: AbortSignal;
};

const HISTORY_LIMIT = 40;
const MAX_TOOL_ROUNDS = 3;
/** A model call that produces nothing for this long is abandoned rather than hanging the turn. */
export const ROUND_TIMEOUT_MS = 60_000;

const MEMORY_TIMEOUT_MS = 5000;

export class ConversationNotFoundError extends Error {}

/** Some SDK streams ignore abort signals once started; this enforces the signal on every step. */
async function* withDeadline<T>(source: AsyncIterable<T>, signal: AbortSignal): AsyncGenerator<T> {
  const iterator = source[Symbol.asyncIterator]();
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  aborted.catch(() => undefined);
  try {
    for (;;) {
      const step = await Promise.race([iterator.next(), aborted]);
      if (step.done) return;
      yield step.value;
    }
  } finally {
    void iterator.return?.();
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

export async function* runChatTurn(deps: BrainDeps, input: ChatTurnInput): AsyncGenerator<ChatEvent> {
  const { provider, registry, store, audit } = deps;
  const inputMode = input.inputMode ?? "text";

  let conversationId = input.conversationId;
  if (conversationId) {
    if (!(await store.conversationExists(conversationId))) throw new ConversationNotFoundError(conversationId);
  } else {
    conversationId = await store.createConversation(titleFrom(input.message));
  }
  yield { type: "conversation", id: conversationId };

  const context: ToolContext = { ...input.context, conversationId };
  // Memory helps but must never hold up a reply.
  const memory = deps.memory ? await withTimeout(deps.memory.contextFor(input.message), MEMORY_TIMEOUT_MS, "") : "";
  const system = systemPrompt(inputMode, { locationShared: !!context.location, now: new Date(), memory });

  await store.appendMessage(conversationId, "user", input.message, inputMode);
  const history = await store.recentMessages(conversationId, HISTORY_LIMIT);
  const working: ChatMessage[] = history.map((m) => ({ role: m.role, content: m.content }));
  // read and internal tools run automatically; write/sensitive tools need the approval flow (M4).
  const tools = registry.definitions({ maxRisk: "internal" });

  let reply = "";
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      let roundText = "";
      const calls: ToolCall[] = [];
      // On the last round tools are withheld so the model must answer in text.
      const offered = round < MAX_TOOL_ROUNDS ? tools : [];
      const deadline = AbortSignal.timeout(deps.roundTimeoutMs ?? ROUND_TIMEOUT_MS);
      const signal = AbortSignal.any([deadline, ...(input.signal ? [input.signal] : [])]);
      for await (const event of withDeadline(provider.stream({ system, messages: working, tools: offered, signal }), signal)) {
        if (event.type === "text") {
          roundText += event.delta;
          reply += event.delta;
          yield { type: "text", delta: event.delta };
        } else if (event.type === "tool-call") {
          calls.push(event.call);
        }
      }
      if (calls.length === 0) break;

      working.push({ role: "assistant", content: roundText, toolCalls: calls });
      for (const call of calls) {
        const { result, event } = await executeCall(deps, call, context);
        working.push({ role: "tool", toolCallId: call.id, name: call.name, result });
        yield event;
      }
    }
  } catch (error) {
    if (reply) await store.appendMessage(conversationId, "assistant", reply, inputMode);
    await audit({ actor: "assistant", action: "chat.turn", outcome: "failure", summary: errorSummary(error) });
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    yield {
      type: "error",
      message: input.signal?.aborted ? "Stopped." : timedOut ? "The model is slow to respond right now. Try again." : "ULTRON couldn't reach the model. Try again.",
    };
    return;
  }

  if (reply) await store.appendMessage(conversationId, "assistant", reply, inputMode);
  await audit({ actor: "assistant", action: "chat.turn", outcome: "success" });
  if (reply) deps.onTurnComplete?.({ conversationId, message: input.message, reply, inputMode });
  yield { type: "done" };
}

async function executeCall(
  { registry, audit }: BrainDeps,
  call: ToolCall,
  context: ToolContext,
): Promise<{ result: unknown; event: ChatEvent }> {
  const decision = registry.decide(call.name, call.args);

  if (decision.kind === "rejected") {
    await audit({ actor: "assistant", action: "tool.call", tool: call.name, outcome: "denied", summary: decision.reason });
    return { result: { error: decision.reason }, event: { type: "tool", name: call.name, status: "refused" } };
  }

  if (decision.kind === "needs-approval") {
    // Not offered to the model in M1, but a model can still name any tool. Never run it.
    await audit({ actor: "assistant", action: "tool.call", tool: call.name, outcome: "denied", summary: `Needs approval: ${decision.description}` });
    return {
      result: { error: "This action needs the owner's approval, which is not available yet." },
      event: { type: "tool", name: call.name, status: "refused", description: decision.description },
    };
  }

  try {
    const result = await decision.tool.run(decision.args, context);
    await audit({ actor: "assistant", action: "tool.call", tool: call.name, outcome: "success", summary: decision.description });
    return { result, event: { type: "tool", name: call.name, status: "ran", description: decision.description } };
  } catch (error) {
    await audit({ actor: "assistant", action: "tool.call", tool: call.name, outcome: "failure", summary: errorSummary(error) });
    return { result: { error: "tool_failed", message: "This did not work. Tell the owner it failed; do not say it succeeded." }, event: { type: "tool", name: call.name, status: "failed", description: decision.description } };
  }
}

function titleFrom(message: string): string {
  const oneLine = message.replace(/\s+/g, " ").trim();
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}...` : oneLine;
}

function errorSummary(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : "Unknown error";
}

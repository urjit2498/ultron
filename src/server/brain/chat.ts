import type { AuditWriter } from "@/server/audit/log";
import type { ChatMessage, ModelProvider, ToolCall } from "@/server/providers/types";
import type { ApprovalService } from "@/server/approvals/service";
import { matchSkill, runningSkillSection, skillCatalogue } from "@/server/skills/match";
import type { Skill, SkillMatch, SkillSource } from "@/server/skills/types";
import type { ToolDefinition } from "@/server/providers/types";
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
  /** Enables write tools: they create an approval instead of running. Without it they're refused. */
  approvals?: Pick<ApprovalService, "request">;
  /** The owner's skills. Without it, no skill can start. */
  skills?: SkillSource;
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
const SKILLS_TIMEOUT_MS = 6000;

/** Handled by the brain itself: switches the turn into a skill. */
export const START_SKILL = "start_skill";

function startSkillDefinition(skills: Skill[]): ToolDefinition {
  return {
    name: START_SKILL,
    description: "Starts one of the owner's skills by name when their request clearly fits it. Pass anything the skill needs (such as a link) as input.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", enum: skills.map((s) => s.name), description: "The skill to start" },
        input: { type: "string", description: "Optional input for the skill" },
      },
      required: ["name"],
    },
  };
}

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
  const baseSystem = systemPrompt(inputMode, { locationShared: !!context.location, now: new Date(), memory });

  // Skills: a trigger phrase starts one before the model runs; otherwise the model may pick one.
  const skillList = deps.skills ? (await withTimeout(deps.skills.list(), SKILLS_TIMEOUT_MS, [] as Skill[])).filter((s) => s.enabled) : [];
  let activeRegistry = registry;
  let running: SkillMatch | null = null;
  let skillSection = skillCatalogue(skillList);
  const activate = async (match: SkillMatch): Promise<ChatEvent> => {
    running = match;
    activeRegistry = registry.restrictTo(match.skill.allowedTools.filter((name) => name !== START_SKILL));
    skillSection = runningSkillSection(match, activeRegistry.names());
    await audit({ actor: "assistant", action: "skill.run", tool: match.skill.name, outcome: "success", summary: match.input ? `Input: ${match.input.slice(0, 200)}` : undefined });
    void deps.skills?.markRun(match.skill.id).catch(() => undefined);
    return { type: "skill", name: match.skill.name };
  };
  const triggered = matchSkill(input.message, skillList);
  if (triggered) yield await activate(triggered);
  const system = () => (skillSection ? `${baseSystem}

${skillSection}` : baseSystem);

  await store.appendMessage(conversationId, "user", input.message, inputMode);
  const history = await store.recentMessages(conversationId, HISTORY_LIMIT);
  const working: ChatMessage[] = history.map((m) => ({ role: m.role, content: m.content }));
  // read and internal tools run automatically; write tools are offered only when approvals exist,
  // and then never run here — they wait for the owner. A running skill narrows this to its own tools.
  const maxRisk = deps.approvals ? "write" : "internal";
  const tools = () => [...activeRegistry.definitions({ maxRisk }), ...(skillList.length && !running ? [startSkillDefinition(skillList)] : [])];

  let reply = "";
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      let roundText = "";
      const calls: ToolCall[] = [];
      // On the last round tools are withheld so the model must answer in text.
      const offered = round < MAX_TOOL_ROUNDS ? tools() : [];
      const deadline = AbortSignal.timeout(deps.roundTimeoutMs ?? ROUND_TIMEOUT_MS);
      const signal = AbortSignal.any([deadline, ...(input.signal ? [input.signal] : [])]);
      for await (const event of withDeadline(provider.stream({ system: system(), messages: working, tools: offered, signal }), signal)) {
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
        if (call.name === START_SKILL) {
          const wanted = String(call.args.name ?? "").toLowerCase();
          const skill = running ? null : skillList.find((s) => s.name.toLowerCase() === wanted);
          if (!skill) {
            working.push({ role: "tool", toolCallId: call.id, name: call.name, result: { error: running ? "a skill is already running" : "unknown_skill" } });
            continue;
          }
          const event = await activate({ skill, input: String(call.args.input ?? "").slice(0, 500) });
          working.push({ role: "tool", toolCallId: call.id, name: call.name, result: { started: skill.name, tools: activeRegistry.names() } });
          yield event;
          continue;
        }
        const { result, event } = await executeCall(deps, activeRegistry, call, context);
        working.push({ role: "tool", toolCallId: call.id, name: call.name, result });
        yield event;
      }
    }
  } catch (error) {
    if (reply) await store.appendMessage(conversationId, "assistant", reply, inputMode);
    await audit({ actor: "assistant", action: "chat.turn", outcome: "failure", summary: errorSummary(error) });
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    const capped = error instanceof Error && error.name === "SpendLimitError";
    yield {
      type: "error",
      message: input.signal?.aborted
        ? "Stopped."
        : capped
          ? error.message
          : timedOut
            ? "The model is slow to respond right now. Try again."
            : "ULTRON couldn't reach the model. Try again.",
    };
    return;
  }

  if (reply) await store.appendMessage(conversationId, "assistant", reply, inputMode);
  await audit({ actor: "assistant", action: "chat.turn", outcome: "success" });
  if (reply) deps.onTurnComplete?.({ conversationId, message: input.message, reply, inputMode });
  yield { type: "done" };
}

async function executeCall(
  deps: BrainDeps,
  registry: ToolRegistry,
  call: ToolCall,
  context: ToolContext,
): Promise<{ result: unknown; event: ChatEvent }> {
  const { audit } = deps;
  const decision = registry.decide(call.name, call.args);

  if (decision.kind === "rejected") {
    await audit({ actor: "assistant", action: "tool.call", tool: call.name, outcome: "denied", summary: decision.reason });
    return { result: { error: decision.reason }, event: { type: "tool", name: call.name, status: "refused" } };
  }

  if (decision.kind === "needs-approval" && deps.approvals && decision.tool.risk === "write") {
    const check = decision.tool.preflight
      ? await decision.tool.preflight(decision.args, context).catch(() => ({ error: "preflight_failed", hint: "Couldn't check this right now." }))
      : {};
    if ("error" in check) {
      await audit({ actor: "assistant", action: "tool.call", tool: call.name, outcome: "denied", summary: `Preflight: ${check.error}` });
      return { result: check, event: { type: "tool", name: call.name, status: "refused", description: decision.description } };
    }
    const description = [check.description ?? decision.description, check.warning].filter(Boolean).join(" — ");
    const approval = await deps.approvals.request({ tool: call.name, args: decision.args, description, conversationId: context.conversationId });
    return {
      result: {
        status: "awaiting_owner_approval",
        action: description,
        instruction: "Ask the owner to confirm this exact action in one short sentence (mention any warning). It has NOT happened yet; do not say it is done.",
      },
      event: { type: "approval", id: approval.id, tool: call.name, description },
    };
  }

  if (decision.kind === "needs-approval") {
    // No approval flow (or a sensitive tool): a model can still name any tool. Never run it.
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

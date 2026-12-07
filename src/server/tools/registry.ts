import type { z } from "zod";
import type { JsonSchema, ToolDefinition } from "@/server/providers/types";

/**
 * read      — runs automatically.
 * internal  — changes only ULTRON's own data (e.g. saving a memory the owner asked for); runs
 *             automatically, is always audited, and is reversible from the app.
 * write     — runs only after the owner approves the exact action.
 * sensitive — always needs approval; tools marked `blocked` never run in v1.
 */
export type RiskLevel = "read" | "internal" | "write" | "sensitive";

/** Per-turn facts a tool may use. Never persisted. */
export type ToolContext = {
  /** The owner's device location for this turn, only when they allowed it in the browser. */
  location?: { latitude: number; longitude: number; accuracyMeters?: number };
  /** The conversation this turn belongs to (set by the brain). */
  conversationId?: string;
};

const RISK_ORDER: Record<RiskLevel, number> = { read: 0, internal: 1, write: 2, sensitive: 3 };

export type Tool<Args = unknown> = {
  name: string;
  description: string;
  risk: RiskLevel;
  blocked?: boolean;
  parameters: JsonSchema;
  schema: z.ZodType<Args>;
  /** Describes exactly what will happen, built from validated args (never from model prose). */
  describe(args: Args): string;
  run(args: Args, context: ToolContext): Promise<unknown>;
};

export type ToolDecision =
  | { kind: "run"; tool: Tool; args: unknown; description: string }
  | { kind: "needs-approval"; tool: Tool; args: unknown; description: string }
  | { kind: "rejected"; reason: string };

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  register<Args>(tool: Tool<Args>): this {
    if (this.tools.has(tool.name)) throw new Error(`Tool "${tool.name}" is already registered`);
    this.tools.set(tool.name, tool as Tool);
    return this;
  }

  /** Tool definitions offered to the model, limited to a maximum risk level. */
  definitions({ maxRisk }: { maxRisk: RiskLevel }): ToolDefinition[] {
    return [...this.tools.values()]
      .filter((t) => !t.blocked && RISK_ORDER[t.risk] <= RISK_ORDER[maxRisk])
      .map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  /** Applies the permission policy to a requested call. Never runs anything. */
  decide(name: string, rawArgs: unknown): ToolDecision {
    const tool = this.tools.get(name);
    if (!tool) return { kind: "rejected", reason: `Unknown tool "${name}"` };
    if (tool.blocked) return { kind: "rejected", reason: `Tool "${name}" is blocked` };
    const parsed = tool.schema.safeParse(rawArgs);
    if (!parsed.success) return { kind: "rejected", reason: `Invalid arguments for "${name}"` };
    const description = tool.describe(parsed.data);
    return tool.risk === "read" || tool.risk === "internal"
      ? { kind: "run", tool, args: parsed.data, description }
      : { kind: "needs-approval", tool, args: parsed.data, description };
  }
}

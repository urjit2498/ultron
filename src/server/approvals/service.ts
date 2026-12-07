import type { AuditWriter } from "@/server/audit/log";
import type { ToolContext, ToolRegistry } from "@/server/tools/registry";

/** How long the owner has to answer before an approval lapses. */
export const APPROVAL_TTL_MS = 10 * 60_000;

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "executed" | "failed";

export type Approval = {
  id: string;
  tool: string;
  args: unknown;
  description: string;
  status: ApprovalStatus;
  conversationId: string | null;
  createdAt: Date;
  expiresAt: Date;
};

export interface ApprovalStore {
  insert(a: { tool: string; args: unknown; description: string; conversationId: string | null; expiresAt: Date }): Promise<Approval>;
  get(id: string): Promise<Approval | null>;
  /** Atomically moves a pending approval to `to`; returns null if it wasn't pending (already decided). */
  claim(id: string, to: "approved" | "rejected" | "expired"): Promise<Approval | null>;
  finish(id: string, status: "executed" | "failed", result: unknown): Promise<void>;
  latestPending(conversationId?: string): Promise<Approval | null>;
}

export type DecisionOutcome =
  | { status: "executed"; message: string; result: unknown }
  | { status: "failed"; message: string }
  | { status: "rejected"; message: string }
  | { status: "expired"; message: string }
  | { status: "not_found"; message: string };

export function createApprovalService({ store, audit, now = () => new Date() }: { store: ApprovalStore; audit: AuditWriter; now?: () => Date }) {
  return {
    async request(input: { tool: string; args: unknown; description: string; conversationId?: string }): Promise<Approval> {
      const approval = await store.insert({
        tool: input.tool,
        args: input.args,
        description: input.description,
        conversationId: input.conversationId ?? null,
        expiresAt: new Date(now().getTime() + APPROVAL_TTL_MS),
      });
      await audit({ actor: "assistant", action: "approval.request", tool: input.tool, outcome: "pending", summary: input.description });
      return approval;
    },

    latestPending: (conversationId?: string) => store.latestPending(conversationId),

    /**
     * Applies the owner's decision. On approval, re-validates the stored arguments against the tool's
     * schema and runs exactly them, once. The model has no part in this step.
     */
    async decide(id: string, decision: "approve" | "reject", registry: ToolRegistry, context: ToolContext = {}): Promise<DecisionOutcome> {
      const existing = await store.get(id);
      if (!existing || existing.status !== "pending") return { status: "not_found", message: "That request has already been handled." };

      if (existing.expiresAt.getTime() < now().getTime()) {
        await store.claim(id, "expired");
        await audit({ actor: "system", action: "approval.expire", tool: existing.tool, outcome: "denied", summary: existing.description });
        return { status: "expired", message: "That request expired. Ask again if you still want it." };
      }

      if (decision === "reject") {
        if (!(await store.claim(id, "rejected"))) return { status: "not_found", message: "That request has already been handled." };
        await audit({ actor: "owner", action: "approval.reject", tool: existing.tool, outcome: "denied", summary: existing.description });
        return { status: "rejected", message: "Okay, I won't do that." };
      }

      const approval = await store.claim(id, "approved");
      if (!approval) return { status: "not_found", message: "That request has already been handled." };
      await audit({ actor: "owner", action: "approval.approve", tool: approval.tool, outcome: "success", summary: approval.description });

      const tool = registry.get(approval.tool);
      const parsed = tool?.schema.safeParse(approval.args);
      if (!tool || tool.blocked || !parsed?.success) {
        await store.finish(id, "failed", { error: "invalid" });
        return { status: "failed", message: "I couldn't do that: the request is no longer valid." };
      }

      try {
        const result = await tool.run(parsed.data, { ...context, conversationId: approval.conversationId ?? undefined });
        const failedResult = typeof result === "object" && result !== null && "error" in result;
        await store.finish(id, failedResult ? "failed" : "executed", result);
        await audit({ actor: "assistant", action: "tool.call", tool: tool.name, outcome: failedResult ? "failure" : "success", summary: approval.description });
        if (failedResult) return { status: "failed", message: tool.confirm?.(result, parsed.data) ?? "That didn't work." };
        return { status: "executed", result, message: tool.confirm?.(result, parsed.data) ?? "Done." };
      } catch (error) {
        await store.finish(id, "failed", { error: error instanceof Error ? error.message : "failed" });
        await audit({ actor: "assistant", action: "tool.call", tool: tool.name, outcome: "failure", summary: approval.description });
        return { status: "failed", message: "That didn't work. Nothing was changed." };
      }
    },
  };
}

export type ApprovalService = ReturnType<typeof createApprovalService>;

export { parseDecision } from "@/lib/decision";

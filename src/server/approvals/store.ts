import "server-only";
import { and, desc, eq, gt } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { approvals } from "@/server/db/schema";
import type { ApprovalStore } from "./service";

const columns = {
  id: approvals.id,
  tool: approvals.tool,
  args: approvals.args,
  description: approvals.description,
  status: approvals.status,
  conversationId: approvals.conversationId,
  createdAt: approvals.createdAt,
  expiresAt: approvals.expiresAt,
};

export const dbApprovalStore: ApprovalStore = {
  async insert(a) {
    const [row] = await getDb().insert(approvals).values(a).returning(columns);
    if (!row) throw new Error("Failed to record approval");
    return row;
  },

  async get(id) {
    const [row] = await getDb().select(columns).from(approvals).where(eq(approvals.id, id)).limit(1);
    return row ?? null;
  },

  async claim(id, to) {
    // The status condition makes this atomic: a second click or a replay finds nothing to claim.
    const [row] = await getDb()
      .update(approvals)
      .set({ status: to, decidedAt: new Date() })
      .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
      .returning(columns);
    return row ?? null;
  },

  async finish(id, status, result) {
    await getDb().update(approvals).set({ status, result: result ?? null }).where(eq(approvals.id, id));
  },

  async latestPending(conversationId) {
    const [row] = await getDb()
      .select(columns)
      .from(approvals)
      .where(and(eq(approvals.status, "pending"), gt(approvals.expiresAt, new Date()), conversationId ? eq(approvals.conversationId, conversationId) : undefined))
      .orderBy(desc(approvals.createdAt))
      .limit(1);
    return row ?? null;
  },
};

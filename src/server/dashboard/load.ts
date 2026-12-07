import "server-only";
import { and, count, desc, eq, gt } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { approvals, auditLog, memories } from "@/server/db/schema";
import { loadAgenda, type Agenda } from "@/server/integrations/google-calendar/agenda";
import { getConnectionStatuses, type ConnectionStatus } from "@/server/status/connections";
import { dbSkillStore } from "@/server/skills/store";
import { getSpendGuard } from "@/server/usage";
import { toFeed, type ActivityItem } from "./activity";

export type Dashboard = {
  agenda: Agenda | null;
  feed: ActivityItem[] | null;
  waiting: { approvals: { id: string; description: string }[]; suggestions: number } | null;
  memory: { total: number; byCategory: { category: string; count: number }[]; recent: { id: string; content: string; category: string }[] } | null;
  statuses: ConnectionStatus[] | null;
  usage: { metric: string; label: string; used: number; limit: number }[] | null;
  skills: { id: string; name: string; description: string; trigger: string | null }[] | null;
};

/** Gives up on a slow source after `ms` so one service never holds up Home. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

export async function loadActivity(limit = 5): Promise<ActivityItem[]> {
  const rows = await getDb().select().from(auditLog).orderBy(desc(auditLog.id)).limit(limit * 12);
  return toFeed(rows, limit);
}

async function loadWaiting(): Promise<Dashboard["waiting"]> {
  const db = getDb();
  const [pending, [suggested]] = await Promise.all([
    db
      .select({ id: approvals.id, description: approvals.description })
      .from(approvals)
      .where(and(eq(approvals.status, "pending"), gt(approvals.expiresAt, new Date())))
      .orderBy(desc(approvals.createdAt))
      .limit(3),
    db.select({ n: count() }).from(memories).where(eq(memories.status, "pending")),
  ]);
  return { approvals: pending, suggestions: suggested?.n ?? 0 };
}

async function loadMemory(): Promise<Dashboard["memory"]> {
  const db = getDb();
  const [byCategory, recent] = await Promise.all([
    db.select({ category: memories.category, count: count() }).from(memories).where(eq(memories.status, "active")).groupBy(memories.category),
    db
      .select({ id: memories.id, content: memories.content, category: memories.category })
      .from(memories)
      .where(eq(memories.status, "active"))
      .orderBy(desc(memories.createdAt))
      .limit(3),
  ]);
  const sorted = [...byCategory].sort((a, b) => b.count - a.count);
  return { total: sorted.reduce((s, c) => s + c.count, 0), byCategory: sorted, recent };
}

export async function loadDashboard(): Promise<Dashboard> {
  const [agenda, feed, waiting, memory, statuses, usage, skills] = await Promise.all([
    within(loadAgenda(1), 3500),
    within(loadActivity(5), 3000),
    within(loadWaiting(), 3000),
    within(loadMemory(), 3000),
    within(getConnectionStatuses(), 3500),
    within(getSpendGuard().usage(), 3000),
    within(
      dbSkillStore.list().then((list) => list.filter((s) => s.enabled).map((s) => ({ id: s.id, name: s.name, description: s.description, trigger: s.triggers[0] ?? null }))),
      3000,
    ),
  ]);
  return { agenda, feed, waiting, memory, statuses, usage, skills };
}

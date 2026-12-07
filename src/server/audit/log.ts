import "server-only";
import { getDb } from "@/server/db/client";
import { auditLog } from "@/server/db/schema";

export type AuditEntry = {
  actor: "owner" | "assistant" | "job" | "system";
  action: string;
  tool?: string;
  /** Human-readable summary. Never include secrets, tokens or raw credentials. */
  summary?: string;
  outcome: "success" | "failure" | "denied" | "pending";
};

export type AuditWriter = (entry: AuditEntry) => Promise<void>;

/** Appends to the audit log. This module deliberately exposes no update or delete. */
export const writeAudit: AuditWriter = async (entry) => {
  await getDb().insert(auditLog).values({
    actor: entry.actor,
    action: entry.action,
    tool: entry.tool ?? null,
    summary: entry.summary?.slice(0, 500) ?? null,
    outcome: entry.outcome,
  });
};

/** For paths where failing to audit must not break the request (e.g. sign-in callbacks). */
export async function writeAuditSafely(entry: AuditEntry): Promise<void> {
  try {
    await writeAudit(entry);
  } catch (error) {
    console.error("audit write failed", { action: entry.action, error: error instanceof Error ? error.message : error });
  }
}

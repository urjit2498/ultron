import { timingSafeEqual } from "node:crypto";
import { writeAuditSafely } from "@/server/audit/log";
import { rateLimited } from "@/server/http/guard";
import { getMemoryService } from "@/server/memory";
import { getModelProvider } from "@/server/providers";
import { getBriefingService } from "@/server/reports";
import type { BriefingKind } from "@/server/reports/briefing";

export const runtime = "nodejs";
export const maxDuration = 60;

const JOBS: Record<string, BriefingKind> = { "daily-brief": "daily_brief", "end-of-day": "end_of_day" };

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Anything else is rejected. */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Scheduled jobs. They only read the owner's data and write ULTRON's own reports; they never call
 * write tools, so nothing outside ULTRON changes without the owner.
 */
export async function GET(request: Request, { params }: { params: Promise<{ job: string }> }) {
  const limited = rateLimited("jobs");
  if (limited) return limited;
  if (!authorized(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const job = (await params).job;
  if (job === "reembed-memories") return reembedMemories();
  const kind = JOBS[job];
  if (!kind) return Response.json({ error: "Unknown job" }, { status: 404 });
  try {
    const report = await getBriefingService(getModelProvider()).generate(kind);
    await writeAuditSafely({ actor: "job", action: `job.${kind}`, outcome: "success", summary: report.title });
    return Response.json({ reportId: report.id, title: report.title });
  } catch (error) {
    await writeAuditSafely({ actor: "job", action: `job.${kind}`, outcome: "failure", summary: error instanceof Error ? error.message.slice(0, 300) : undefined });
    return Response.json({ error: "Job failed" }, { status: 500 });
  }
}

/**
 * After switching ULTRON_EMBEDDING_MODEL (for example from Gemini to a local embeddinggemma), re-embeds
 * memories in batches. Call again until `remaining` is 0. Only rewrites ULTRON's own memory vectors.
 */
async function reembedMemories() {
  try {
    const result = await getMemoryService(getModelProvider()).reembedStale(50);
    return Response.json(result);
  } catch (error) {
    await writeAuditSafely({ actor: "job", action: "job.reembed_memories", outcome: "failure", summary: error instanceof Error ? error.message.slice(0, 300) : undefined });
    return Response.json({ error: "Job failed" }, { status: 500 });
  }
}

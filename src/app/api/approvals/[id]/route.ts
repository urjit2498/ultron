import { z } from "zod";
import { getApprovalService } from "@/server/approvals";
import { getOwner } from "@/server/auth/auth";
import { getMemoryService } from "@/server/memory";
import { getModelProvider } from "@/server/providers";
import { createToolRegistry } from "@/server/tools";

export const runtime = "nodejs";

const bodySchema = z.object({ decision: z.enum(["approve", "reject"]) });

/** The owner's decision on a pending write action. Runs exactly the stored, validated arguments once. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = z.uuid().safeParse((await params).id);
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!id.success || !body.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  const provider = getModelProvider();
  const outcome = await getApprovalService().decide(id.data, body.data.decision, createToolRegistry(provider, getMemoryService(provider)));
  return Response.json(outcome, { status: outcome.status === "not_found" ? 409 : 200 });
}

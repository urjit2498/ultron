import { z } from "zod";
import { getOwner } from "@/server/auth/auth";
import { getMemoryService, MEMORY_CATEGORIES } from "@/server/memory";
import { dbMemoryStore } from "@/server/memory/store";
import { getModelProvider } from "@/server/providers";

export const runtime = "nodejs";

const listQuery = z.object({
  status: z.enum(["active", "pending"]).default("active"),
  q: z.string().trim().max(200).optional(),
});

/** Lists memories; with `q`, a semantic search over active memories. */
export async function GET(request: Request) {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const params = listQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!params.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const { status, q } = params.data;
  const memories = q ? await getMemoryService(getModelProvider()).recall(q, 30) : await dbMemoryStore.list({ status });
  return Response.json({ memories });
}

const createBody = z.object({ content: z.string().trim().min(3).max(300), category: z.enum(MEMORY_CATEGORIES) });

/** The owner adds a memory by hand: active immediately. */
export async function POST(request: Request) {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = createBody.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Write 3–300 characters and pick a category." }, { status: 400 });
  const { memory, duplicate } = await getMemoryService(getModelProvider()).remember(body.data.content, body.data.category, "manual");
  return Response.json({ memory, duplicate }, { status: duplicate ? 200 : 201 });
}

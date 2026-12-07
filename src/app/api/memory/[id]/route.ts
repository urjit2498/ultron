import { z } from "zod";
import { getOwner } from "@/server/auth/auth";
import { getMemoryService, MEMORY_CATEGORIES } from "@/server/memory";
import { getModelProvider } from "@/server/providers";

export const runtime = "nodejs";

const patchBody = z
  .object({
    content: z.string().trim().min(3).max(300).optional(),
    category: z.enum(MEMORY_CATEGORIES).optional(),
    pinned: z.boolean().optional(),
    review: z.enum(["approve", "reject"]).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to change");

type Params = { params: Promise<{ id: string }> };

async function idFrom(params: Params["params"]) {
  const parsed = z.uuid().safeParse((await params).id);
  return parsed.success ? parsed.data : null;
}

export async function PATCH(request: Request, { params }: Params) {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = await idFrom(params);
  const body = patchBody.safeParse(await request.json().catch(() => null));
  if (!id || !body.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  const service = getMemoryService(getModelProvider());
  const { review, ...edits } = body.data;
  let memory = review ? await service.review(id, review) : null;
  if (Object.keys(edits).length) memory = await service.edit(id, edits);
  return memory ? Response.json({ memory }) : Response.json({ error: "Not found" }, { status: 404 });
}

export async function DELETE(_request: Request, { params }: Params) {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = await idFrom(params);
  if (!id) return Response.json({ error: "Invalid request" }, { status: 400 });
  const removed = await getMemoryService(getModelProvider()).forget(id);
  return removed ? new Response(null, { status: 204 }) : Response.json({ error: "Not found" }, { status: 404 });
}

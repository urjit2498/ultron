import { z } from "zod";
import { writeAudit } from "@/server/audit/log";
import { guard } from "@/server/http/guard";
import { getMemoryService } from "@/server/memory";
import { getModelProvider } from "@/server/providers";
import { dbSkillStore } from "@/server/skills/store";
import { skillPatchSchema } from "@/server/skills/validate";
import { createToolRegistry } from "@/server/tools";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

async function idFrom(params: Params["params"]) {
  const parsed = z.uuid().safeParse((await params).id);
  return parsed.success ? parsed.data : null;
}

export async function PATCH(request: Request, { params }: Params) {
  const denied = await guard(request, "skills");
  if (denied) return denied;
  const id = await idFrom(params);
  const tools = createToolRegistry(getModelProvider(), getMemoryService(getModelProvider())).names();
  const body = skillPatchSchema(tools).safeParse(await request.json().catch(() => null));
  if (!id || !body.success) return Response.json({ error: body.error?.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  try {
    const skill = await dbSkillStore.update(id, body.data);
    if (!skill) return Response.json({ error: "Not found" }, { status: 404 });
    await writeAudit({ actor: "owner", action: "skill.update", tool: skill.name, outcome: "success" });
    return Response.json({ skill });
  } catch {
    return Response.json({ error: "A skill with that name already exists." }, { status: 409 });
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const denied = await guard(request, "skills");
  if (denied) return denied;
  const id = await idFrom(params);
  if (!id) return Response.json({ error: "Invalid request" }, { status: 400 });
  const skill = await dbSkillStore.get(id);
  if (!skill || !(await dbSkillStore.remove(id))) return Response.json({ error: "Not found" }, { status: 404 });
  await writeAudit({ actor: "owner", action: "skill.delete", tool: skill.name, outcome: "success" });
  return new Response(null, { status: 204 });
}

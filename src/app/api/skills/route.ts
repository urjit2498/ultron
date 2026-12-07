import { writeAudit } from "@/server/audit/log";
import { guard } from "@/server/http/guard";
import { getMemoryService } from "@/server/memory";
import { getModelProvider } from "@/server/providers";
import { dbSkillStore } from "@/server/skills/store";
import { skillSchema } from "@/server/skills/validate";
import { createToolRegistry } from "@/server/tools";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await guard(request, "skills");
  if (denied) return denied;
  return Response.json({ skills: await dbSkillStore.list() });
}

export async function POST(request: Request) {
  const denied = await guard(request, "skills");
  if (denied) return denied;
  const tools = createToolRegistry(getModelProvider(), getMemoryService(getModelProvider())).names();
  const body = skillSchema(tools).safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: body.error.issues[0]?.message ?? "Invalid skill" }, { status: 400 });
  try {
    const skill = await dbSkillStore.create(body.data);
    await writeAudit({ actor: "owner", action: "skill.create", tool: skill.name, outcome: "success" });
    return Response.json({ skill }, { status: 201 });
  } catch {
    return Response.json({ error: "A skill with that name already exists." }, { status: 409 });
  }
}

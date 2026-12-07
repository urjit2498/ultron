import { writeAudit } from "@/server/audit/log";
import { getOwner } from "@/server/auth/auth";
import { getSetting, profileSchema, setSetting } from "@/server/settings/store";

export const runtime = "nodejs";

export async function GET() {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json({ profile: (await getSetting("profile")) ?? profileSchema.parse({}) });
}

export async function PUT(request: Request) {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = profileSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Each section can be up to 1000 characters." }, { status: 400 });
  await setSetting("profile", body.data);
  await writeAudit({ actor: "owner", action: "profile.update", outcome: "success" });
  return Response.json({ profile: body.data });
}


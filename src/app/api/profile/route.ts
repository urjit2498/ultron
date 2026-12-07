import { guard } from "@/server/http/guard";
import { writeAudit } from "@/server/audit/log";
import { getSetting, profileSchema, setSetting } from "@/server/settings/store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await guard(request, "profile");
  if (denied) return denied;
  return Response.json({ profile: (await getSetting("profile")) ?? profileSchema.parse({}) });
}

export async function PUT(request: Request) {
  const denied = await guard(request, "profile");
  if (denied) return denied;
  const body = profileSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Each section can be up to 1000 characters." }, { status: 400 });
  await setSetting("profile", body.data);
  await writeAudit({ actor: "owner", action: "profile.update", outcome: "success" });
  return Response.json({ profile: body.data });
}


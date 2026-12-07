import { z } from "zod";
import { writeAudit } from "@/server/audit/log";
import { listSources, removeIcsSource, updateSource } from "@/server/calendars";
import { CALENDAR_COLORS } from "@/server/calendars/colors";
import { guard } from "@/server/http/guard";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    color: z.enum(CALENDAR_COLORS),
    enabled: z.boolean(),
    isDefault: z.literal(true),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "Nothing to change");

export async function PATCH(request: Request, { params }: Params) {
  const denied = await guard(request, "calendars");
  if (denied) return denied;
  const id = z.uuid().safeParse((await params).id);
  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!id.success || !body.success) return Response.json({ error: body.error?.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  const source = (await listSources()).find((s) => s.id === id.data);
  if (!source) return Response.json({ error: "Not found" }, { status: 404 });
  if (body.data.isDefault && !source.canWrite) return Response.json({ error: "ULTRON can't add events to that calendar, so it can't be the default." }, { status: 400 });
  await updateSource(id.data, { ...body.data, ...(body.data.isDefault ? { enabled: true } : {}) });
  return Response.json({ ok: true });
}

/** Removes a calendar added by link. Google calendars are switched off instead. */
export async function DELETE(request: Request, { params }: Params) {
  const denied = await guard(request, "calendars");
  if (denied) return denied;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const source = (await listSources()).find((s) => s.id === id.data);
  if (!source) return Response.json({ error: "Not found" }, { status: 404 });
  if (source.kind !== "ics") return Response.json({ error: "Google calendars can be switched off, not removed. Disconnect the account to remove them all." }, { status: 400 });
  await removeIcsSource(id.data);
  await writeAudit({ actor: "owner", action: "calendar.remove_link", tool: "calendar", outcome: "success", summary: source.label });
  return new Response(null, { status: 204 });
}

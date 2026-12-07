import { z } from "zod";
import { listAccounts, removeAccount, renameAccount, syncAccountCalendars } from "@/server/calendars";
import { guard } from "@/server/http/guard";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

async function accountId(params: Params["params"]) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return null;
  return (await listAccounts()).some((a) => a.id === id.data) ? id.data : null;
}

/** Rename an account ("Work", "Personal"). */
export async function PATCH(request: Request, { params }: Params) {
  const denied = await guard(request, "calendars");
  if (denied) return denied;
  const body = z.object({ label: z.string().trim().min(1).max(40) }).safeParse(await request.json().catch(() => null));
  const id = await accountId(params);
  if (!body.success) return Response.json({ error: "Give the account a name" }, { status: 400 });
  if (!id) return Response.json({ error: "Not found" }, { status: 404 });
  await renameAccount(id, body.data.label);
  return Response.json({ ok: true });
}

/** Re-read the account's calendar list (picks up calendars shared with it since). */
export async function POST(request: Request, { params }: Params) {
  const denied = await guard(request, "calendars");
  if (denied) return denied;
  const id = await accountId(params);
  if (!id) return Response.json({ error: "Not found" }, { status: 404 });
  try {
    return Response.json({ added: await syncAccountCalendars(id) });
  } catch {
    return Response.json({ error: "Google didn't respond. If this keeps happening, reconnect the account." }, { status: 502 });
  }
}

/** Disconnect one account: its tokens and calendars are deleted; other accounts are untouched. */
export async function DELETE(request: Request, { params }: Params) {
  const denied = await guard(request, "calendars");
  if (denied) return denied;
  const id = await accountId(params);
  if (!id) return Response.json({ error: "Not found" }, { status: 404 });
  await removeAccount(id);
  return new Response(null, { status: 204 });
}

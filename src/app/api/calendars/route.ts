import { z } from "zod";
import { writeAudit } from "@/server/audit/log";
import { addIcsSource, IcsFetchError, listAccounts, listSources } from "@/server/calendars";
import { guard } from "@/server/http/guard";

export const runtime = "nodejs";

/** Accounts and calendars for the manager. Never includes tokens or private calendar links. */
export async function GET(request: Request) {
  const denied = await guard(request, "calendars");
  if (denied) return denied;
  const [accounts, sources] = await Promise.all([listAccounts(), listSources()]);
  return Response.json({ accounts, sources });
}

const addSchema = z.object({
  label: z.string().trim().min(1, "Give the calendar a name").max(60),
  url: z.string().trim().min(10, "Paste the calendar's secret address").max(2000),
});

const ADD_ERRORS: Record<string, string> = {
  blocked_address: "That isn't a usable calendar link. Paste the secret address in iCal format (https:// or webcal://).",
  link_expired: "That link no longer works. It may have been reset; copy a fresh one.",
  not_a_calendar: "That link didn't return a calendar. Use the secret address in iCal format.",
  too_large: "That calendar is too large to import (over 5 MB).",
  failed: "Couldn't reach that link. Check it and try again.",
};

/** Adds a read-only calendar from its secret iCal address. */
export async function POST(request: Request) {
  const denied = await guard(request, "calendars");
  if (denied) return denied;
  const body = addSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: body.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  try {
    const source = await addIcsSource(body.data.url, body.data.label);
    await writeAudit({ actor: "owner", action: "calendar.add_link", tool: "calendar", outcome: "success", summary: body.data.label });
    return Response.json({ source }, { status: 201 });
  } catch (error) {
    const reason = error instanceof IcsFetchError ? error.reason : "failed";
    return Response.json({ error: ADD_ERRORS[reason] ?? ADD_ERRORS.failed }, { status: 400 });
  }
}

import { cookies } from "next/headers";
import { getOwner } from "@/server/auth/auth";
import { safeReturnPath } from "@/server/http/guard";
import { saveAccount } from "@/server/calendars";
import { saveConnection } from "@/server/integrations/google/connection";
import { CALLBACK_PATH, exchangeCode } from "@/server/integrations/google/oauth";

export const runtime = "nodejs";

function back(request: Request, path: string, status: string) {
  const target = new URL(path, request.url);
  target.searchParams.set("connect", status);
  return Response.redirect(target);
}

export async function GET(request: Request) {
  if (!(await getOwner())) return Response.redirect(new URL("/signin", request.url));
  const url = new URL(request.url);
  const jar = await cookies();
  const raw = jar.get("ultron_oauth")?.value;
  jar.delete({ name: "ultron_oauth", path: CALLBACK_PATH });

  let pending: { nonce: string; service: "calendar" | "youtube"; returnTo: string } | null = null;
  try {
    pending = raw ? JSON.parse(raw) : null;
  } catch {
    pending = null;
  }
  if (!pending || url.searchParams.get("state") !== pending.nonce) return back(request, "/settings", "invalid_state");
  pending.returnTo = safeReturnPath(pending.returnTo, "/meetings");
  const error = url.searchParams.get("error");
  // Workspace admins can block unverified apps: send the owner to the alternatives (share or iCal link).
  if (error) return back(request, pending.returnTo, /admin_policy|org_internal|disallowed|blocked/i.test(error) ? "blocked" : "denied");

  const code = url.searchParams.get("code");
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
  if (!code || !GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return back(request, pending.returnTo, "failed");

  try {
    const tokens = await exchangeCode({ clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, redirectUri: new URL(CALLBACK_PATH, url.origin).toString(), code });
    if (pending.service === "calendar") {
      const account = await saveAccount(tokens);
      return back(request, pending.returnTo, account.isNew ? "added" : "ok");
    }
    await saveConnection("youtube", tokens);
    return back(request, pending.returnTo, "ok");
  } catch (error) {
    console.error("Google connection failed", error instanceof Error ? error.message : error);
    return back(request, pending.returnTo, "failed");
  }
}

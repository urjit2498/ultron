import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { getOwner } from "@/server/auth/auth";
import { rateLimited, safeReturnPath } from "@/server/http/guard";
import { buildAuthUrl, CALLBACK_PATH, GOOGLE_SCOPES } from "@/server/integrations/google/oauth";

export const runtime = "nodejs";

const SERVICES = {
  // Read first; write is requested only when the owner asks ULTRON to change the calendar.
  calendar: (write: boolean) => [GOOGLE_SCOPES.calendarRead, ...(write ? [GOOGLE_SCOPES.calendarWrite] : [])],
  youtube: () => [GOOGLE_SCOPES.youtubeRead],
} as const;

export async function GET(request: Request) {
  if (!(await getOwner())) return Response.redirect(new URL("/signin", request.url));
  const limited = rateLimited("connect");
  if (limited) return limited;
  const url = new URL(request.url);
  const service = url.searchParams.get("service");
  if (service !== "calendar" && service !== "youtube") return Response.json({ error: "Unknown service" }, { status: 400 });
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return Response.json({ error: "GOOGLE_CLIENT_ID is not set" }, { status: 503 });

  const write = url.searchParams.get("write") === "1";
  const returnTo = safeReturnPath(url.searchParams.get("return"), "/meetings");
  const nonce = randomBytes(24).toString("base64url");
  // CSRF protection: the callback only proceeds when this cookie matches the returned state.
  (await cookies()).set("ultron_oauth", JSON.stringify({ nonce, service, returnTo }), {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: CALLBACK_PATH,
    maxAge: 600,
  });
  const scopes = service === "calendar" ? SERVICES.calendar(write) : SERVICES.youtube();
  return Response.redirect(buildAuthUrl({ clientId, redirectUri: new URL(CALLBACK_PATH, url.origin).toString(), scopes, state: nonce }));
}

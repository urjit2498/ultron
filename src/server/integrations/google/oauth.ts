// Google OAuth 2.0 for service connections (Calendar, YouTube), separate from sign-in so scopes can be
// requested incrementally: read-only first, write only when the owner first asks ULTRON to change something.

export const GOOGLE_SCOPES = {
  calendarRead: "https://www.googleapis.com/auth/calendar.readonly",
  calendarWrite: "https://www.googleapis.com/auth/calendar.events",
  youtubeRead: "https://www.googleapis.com/auth/youtube.readonly",
} as const;

export const CALLBACK_PATH = "/api/connect/google/callback";

export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: number; scopes: string[] };

export class OAuthError extends Error {
  constructor(
    message: string,
    /** "invalid_grant" means the refresh token was revoked or expired: the owner must reconnect. */
    readonly code: string,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

export function buildAuthUrl({ clientId, redirectUri, scopes, state }: { clientId: string; redirectUri: string; scopes: string[]; state: string }): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    // Let the owner pick which Google account (work or personal), and always ask for consent so Google
    // returns a refresh token even on a repeat connection.
    prompt: "select_account consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };

async function tokenRequest(body: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenResponse> {
  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || !json.access_token) throw new OAuthError(json.error_description ?? "Google token request failed", json.error ?? `http_${response.status}`);
  return json;
}

export async function exchangeCode(
  { clientId, clientSecret, redirectUri, code }: { clientId: string; clientSecret: string; redirectUri: string; code: string },
  fetchImpl: typeof fetch = fetch,
  now = Date.now,
): Promise<TokenSet> {
  const json = await tokenRequest({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code, grant_type: "authorization_code" }, fetchImpl);
  return { accessToken: json.access_token!, refreshToken: json.refresh_token ?? null, expiresAt: now() + (json.expires_in ?? 3600) * 1000, scopes: (json.scope ?? "").split(" ").filter(Boolean) };
}

export async function refreshAccessToken(
  { clientId, clientSecret, refreshToken }: { clientId: string; clientSecret: string; refreshToken: string },
  fetchImpl: typeof fetch = fetch,
  now = Date.now,
): Promise<Pick<TokenSet, "accessToken" | "expiresAt">> {
  const json = await tokenRequest({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }, fetchImpl);
  return { accessToken: json.access_token!, expiresAt: now() + (json.expires_in ?? 3600) * 1000 };
}

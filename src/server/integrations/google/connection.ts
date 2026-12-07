import "server-only";
import { eq } from "drizzle-orm";
import { writeAuditSafely } from "@/server/audit/log";
import { decryptToken, encryptToken } from "@/server/auth/token-crypto";
import { getDb } from "@/server/db/client";
import { connections } from "@/server/db/schema";
import { OAuthError, refreshAccessToken, type TokenSet } from "./oauth";

export type GoogleService = "google_calendar" | "youtube";

export type ConnectionState =
  | { state: "connected"; scopes: string[] }
  | { state: "reconnect_needed" }
  | { state: "not_connected" }
  | { state: "not_configured"; missing: string[] };

/** Why a Google call couldn't be made; tools turn this into a sentence for the owner. */
export class ConnectionError extends Error {
  constructor(readonly reason: "not_connected" | "reconnect_needed" | "missing_scope" | "not_configured") {
    super(reason);
    this.name = "ConnectionError";
  }
}

function credentials(): { missing: string[] } | { clientId: string; clientSecret: string; key: string } {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, TOKEN_ENCRYPTION_KEY: key } = process.env;
  const missing = [!clientId && "GOOGLE_CLIENT_ID", !clientSecret && "GOOGLE_CLIENT_SECRET", !key && "TOKEN_ENCRYPTION_KEY"].filter(Boolean) as string[];
  return missing.length ? { missing } : { clientId: clientId!, clientSecret: clientSecret!, key: key! };
}

export async function connectionState(service: GoogleService): Promise<ConnectionState> {
  const creds = credentials();
  if ("missing" in creds) return { state: "not_configured", missing: creds.missing };
  const [row] = await getDb().select({ status: connections.status, scopes: connections.scopes }).from(connections).where(eq(connections.provider, service)).limit(1);
  if (!row) return { state: "not_connected" };
  if (row.status !== "connected") return { state: "reconnect_needed" };
  return { state: "connected", scopes: row.scopes };
}

/** Stores a fresh token set (encrypted). Keeps the previous refresh token if Google didn't send a new one. */
export async function saveConnection(service: GoogleService, tokens: TokenSet): Promise<void> {
  const creds = credentials();
  if ("missing" in creds) throw new ConnectionError("not_configured");
  const db = getDb();
  const [existing] = await db.select({ encryptedTokens: connections.encryptedTokens }).from(connections).where(eq(connections.provider, service)).limit(1);
  const previousRefresh = existing?.encryptedTokens ? (JSON.parse(decryptToken(existing.encryptedTokens, creds.key)) as TokenSet).refreshToken : null;
  const stored: TokenSet = { ...tokens, refreshToken: tokens.refreshToken ?? previousRefresh };
  if (!stored.refreshToken) throw new OAuthError("Google did not return a refresh token", "no_refresh_token");
  const encryptedTokens = encryptToken(JSON.stringify(stored), creds.key);
  await db
    .insert(connections)
    .values({ provider: service, status: "connected", scopes: tokens.scopes, encryptedTokens })
    .onConflictDoUpdate({ target: connections.provider, set: { status: "connected", scopes: tokens.scopes, encryptedTokens, updatedAt: new Date() } });
  await writeAuditSafely({ actor: "owner", action: "connection.connect", tool: service, outcome: "success", summary: `Scopes: ${tokens.scopes.join(" ")}` });
}

export async function disconnect(service: GoogleService): Promise<void> {
  await getDb().delete(connections).where(eq(connections.provider, service));
  await writeAuditSafely({ actor: "owner", action: "connection.disconnect", tool: service, outcome: "success" });
}

/**
 * A valid access token for the service, refreshing when needed. A revoked or expired refresh token
 * marks the connection so the app can show "Reconnect".
 */
export async function getAccessToken(service: GoogleService, requiredScope?: string): Promise<string> {
  const creds = credentials();
  if ("missing" in creds) throw new ConnectionError("not_configured");
  const db = getDb();
  const [row] = await db.select().from(connections).where(eq(connections.provider, service)).limit(1);
  if (!row?.encryptedTokens) throw new ConnectionError("not_connected");
  if (row.status !== "connected") throw new ConnectionError("reconnect_needed");
  if (requiredScope && !row.scopes.includes(requiredScope)) throw new ConnectionError("missing_scope");

  const tokens = JSON.parse(decryptToken(row.encryptedTokens, creds.key)) as TokenSet;
  if (tokens.expiresAt - 60_000 > Date.now()) return tokens.accessToken;

  try {
    const fresh = await refreshAccessToken({ clientId: creds.clientId, clientSecret: creds.clientSecret, refreshToken: tokens.refreshToken! });
    const next: TokenSet = { ...tokens, ...fresh };
    await db.update(connections).set({ encryptedTokens: encryptToken(JSON.stringify(next), creds.key), updatedAt: new Date() }).where(eq(connections.provider, service));
    return next.accessToken;
  } catch (error) {
    if (error instanceof OAuthError && error.code === "invalid_grant") {
      await db.update(connections).set({ status: "revoked", updatedAt: new Date() }).where(eq(connections.provider, service));
      await writeAuditSafely({ actor: "system", action: "connection.revoked", tool: service, outcome: "failure", summary: "Refresh token rejected; reconnect needed" });
      throw new ConnectionError("reconnect_needed");
    }
    throw error;
  }
}

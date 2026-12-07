import "server-only";
import { and, eq } from "drizzle-orm";
import { writeAuditSafely } from "@/server/audit/log";
import { decryptToken, encryptToken } from "@/server/auth/token-crypto";
import { getDb } from "@/server/db/client";
import { calendarSources, connections, googleAccounts } from "@/server/db/schema";
import { createCalendarClient, type CalendarClient } from "@/server/integrations/google-calendar/client";
import { ConnectionError } from "@/server/integrations/google/connection";
import { GOOGLE_SCOPES, OAuthError, refreshAccessToken, type TokenSet } from "@/server/integrations/google/oauth";
import { pickColor } from "./colors";

function credentials() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, TOKEN_ENCRYPTION_KEY: key } = process.env;
  if (!clientId || !clientSecret || !key) throw new ConnectionError("not_configured");
  return { clientId, clientSecret, key };
}

/**
 * A valid access token for one connected Google account. Each account refreshes on its own; a revoked
 * refresh token marks only that account as needing to reconnect.
 */
export async function accountToken(accountId: string, write = false): Promise<string> {
  const { clientId, clientSecret, key } = credentials();
  const db = getDb();
  const [row] = await db.select().from(googleAccounts).where(eq(googleAccounts.id, accountId)).limit(1);
  if (!row) throw new ConnectionError("not_connected");
  if (row.status !== "connected") throw new ConnectionError("reconnect_needed");
  if (write && !row.scopes.includes(GOOGLE_SCOPES.calendarWrite)) throw new ConnectionError("missing_scope");

  const tokens = JSON.parse(decryptToken(row.encryptedTokens, key)) as TokenSet;
  if (tokens.expiresAt - 60_000 > Date.now()) return tokens.accessToken;
  try {
    const fresh = await refreshAccessToken({ clientId, clientSecret, refreshToken: tokens.refreshToken! });
    await db
      .update(googleAccounts)
      .set({ encryptedTokens: encryptToken(JSON.stringify({ ...tokens, ...fresh }), key), updatedAt: new Date() })
      .where(eq(googleAccounts.id, accountId));
    return fresh.accessToken;
  } catch (error) {
    if (error instanceof OAuthError && error.code === "invalid_grant") {
      await db.update(googleAccounts).set({ status: "revoked", updatedAt: new Date() }).where(eq(googleAccounts.id, accountId));
      await writeAuditSafely({ actor: "system", action: "connection.revoked", tool: "google_calendar", outcome: "failure", summary: `${row.label}: reconnect needed` });
      throw new ConnectionError("reconnect_needed");
    }
    throw error;
  }
}

export function clientFor(accountId: string): CalendarClient {
  return createCalendarClient((write) => accountToken(accountId, write));
}

/** Copies the account's calendar list into calendar sources; new shared calendars start switched on if Google shows them. */
export async function syncAccountCalendars(accountId: string): Promise<number> {
  const db = getDb();
  const [account] = await db.select({ label: googleAccounts.label }).from(googleAccounts).where(eq(googleAccounts.id, accountId)).limit(1);
  const list = await clientFor(accountId).calendarList();
  const existing = await db.select().from(calendarSources);
  const hasDefault = existing.some((s) => s.isDefault);
  let added = 0;
  for (const c of list) {
    const known = existing.find((s) => s.accountId === accountId && s.calendarId === c.id);
    if (known) {
      await db.update(calendarSources).set({ canWrite: c.canWrite }).where(eq(calendarSources.id, known.id));
      continue;
    }
    await db.insert(calendarSources).values({
      kind: "google",
      accountId,
      calendarId: c.id,
      // The account's own calendar takes the account's name ("Work"), so "my work calendar" finds it.
      label: (c.primary && account ? account.label : c.name).slice(0, 60),
      color: c.color ?? pickColor(existing.length + added),
      // A calendar already read through another connected account (e.g. a work calendar shared to
      // personal Gmail while work is also connected) starts switched off, so it isn't read twice.
      enabled: (c.primary || c.selected) && !existing.some((s) => s.calendarId === c.id),
      canWrite: c.canWrite,
      isDefault: !hasDefault && c.primary && added === 0,
    });
    added++;
  }
  return added;
}

/** Saves a newly connected account (or refreshes one connected again), then syncs its calendars. */
export async function saveAccount(tokens: TokenSet): Promise<{ id: string; email: string; isNew: boolean }> {
  const { key } = credentials();
  // Ask Google who this is: the primary calendar's id is the account's address.
  const probe = createCalendarClient(async () => tokens.accessToken);
  const email = (await probe.primaryId()).toLowerCase();
  const db = getDb();
  const [existing] = await db.select().from(googleAccounts).where(eq(googleAccounts.email, email)).limit(1);
  const previousRefresh = existing ? (JSON.parse(decryptToken(existing.encryptedTokens, key)) as TokenSet).refreshToken : null;
  const stored: TokenSet = { ...tokens, refreshToken: tokens.refreshToken ?? previousRefresh };
  if (!stored.refreshToken) throw new OAuthError("Google did not return a refresh token", "no_refresh_token");
  const encryptedTokens = encryptToken(JSON.stringify(stored), key);
  const taken = new Set((await db.select({ label: googleAccounts.label }).from(googleAccounts)).map((r) => r.label));
  const base = email.endsWith("@gmail.com") || email.endsWith("@googlemail.com") ? "Personal" : "Work";
  let label = existing?.label ?? base;
  for (let n = 2; !existing && taken.has(label); n++) label = `${base} ${n}`;
  const [row] = await db
    .insert(googleAccounts)
    .values({ email, label, status: "connected", scopes: tokens.scopes, encryptedTokens })
    .onConflictDoUpdate({ target: googleAccounts.email, set: { status: "connected", scopes: tokens.scopes, encryptedTokens, updatedAt: new Date() } })
    .returning({ id: googleAccounts.id });
  await writeAuditSafely({ actor: "owner", action: "connection.connect", tool: "google_calendar", outcome: "success", summary: `${label} account connected` });
  await syncAccountCalendars(row!.id).catch(() => 0);
  return { id: row!.id, email, isNew: !existing };
}

export async function removeAccount(accountId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db.delete(googleAccounts).where(eq(googleAccounts.id, accountId)).returning({ label: googleAccounts.label });
  if (row) await writeAuditSafely({ actor: "owner", action: "connection.disconnect", tool: "google_calendar", outcome: "success", summary: `${row.label} account removed` });
  return !!row;
}

/**
 * One-time move of the earlier single Calendar connection (`connections` table) into a google_accounts
 * row with its calendars, so nothing has to be reconnected. Safe to call on every load.
 */
export async function migrateLegacyConnection(): Promise<void> {
  const db = getDb();
  const [legacy] = await db.select().from(connections).where(and(eq(connections.provider, "google_calendar"))).limit(1);
  if (!legacy?.encryptedTokens) return;
  const { key } = credentials();
  try {
    if (legacy.status === "connected") {
      const tokens = JSON.parse(decryptToken(legacy.encryptedTokens, key)) as TokenSet;
      // Make sure the access token is fresh before identifying the account.
      const { clientId, clientSecret } = credentials();
      const fresh = tokens.expiresAt - 60_000 > Date.now() ? tokens : { ...tokens, ...(await refreshAccessToken({ clientId, clientSecret, refreshToken: tokens.refreshToken! })) };
      await saveAccount({ ...fresh, scopes: legacy.scopes });
    }
    await db.delete(connections).where(eq(connections.provider, "google_calendar"));
  } catch {
    // Leave the legacy row; the owner can reconnect from Meetings.
  }
}

export type AccountView = { id: string; email: string; label: string; status: string; canWrite: boolean };

/** Connected Google accounts without any token material. */
export async function listAccounts(): Promise<AccountView[]> {
  const rows = await getDb().select().from(googleAccounts).orderBy(googleAccounts.createdAt);
  return rows.map((r) => ({ id: r.id, email: r.email, label: r.label, status: r.status, canWrite: r.scopes.includes(GOOGLE_SCOPES.calendarWrite) }));
}

/** Renames an account and its own (primary) calendar, whose id is the account's address. */
export async function renameAccount(accountId: string, label: string): Promise<boolean> {
  const db = getDb();
  const rows = await db.update(googleAccounts).set({ label, updatedAt: new Date() }).where(eq(googleAccounts.id, accountId)).returning({ email: googleAccounts.email });
  if (!rows[0]) return false;
  await db.update(calendarSources).set({ label }).where(and(eq(calendarSources.accountId, accountId), eq(calendarSources.calendarId, rows[0].email)));
  return true;
}

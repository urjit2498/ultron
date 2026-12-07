import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { normaliseIcsUrl } from "@/lib/ics";
import { DEFAULT_TIME_ZONE } from "@/lib/time";
import { decryptToken, encryptToken } from "@/server/auth/token-crypto";
import { getDb } from "@/server/db/client";
import { calendarSources, googleAccounts } from "@/server/db/schema";
import { clientFor, migrateLegacyConnection } from "./accounts";
import { pickColor } from "./colors";
import { fetchIcs, IcsFetchError } from "./fetch-ics";
import { createCalendarHub, type CalendarHub, type Source } from "./hub";

const ICS_CACHE_MS = 10 * 60_000;
const icsCache = new Map<string, { at: number; text: string }>();
let migrated: Promise<void> | null = null;

function key(): string {
  const k = process.env.TOKEN_ENCRYPTION_KEY;
  if (!k) throw Object.assign(new Error("TOKEN_ENCRYPTION_KEY is not set"), { reason: "not_configured" });
  return k;
}

export async function listSources(): Promise<Source[]> {
  migrated ??= migrateLegacyConnection().catch(() => undefined);
  await migrated;
  const rows = await getDb()
    .select({
      id: calendarSources.id,
      kind: calendarSources.kind,
      accountId: calendarSources.accountId,
      calendarId: calendarSources.calendarId,
      label: calendarSources.label,
      color: calendarSources.color,
      enabled: calendarSources.enabled,
      canWrite: calendarSources.canWrite,
      isDefault: calendarSources.isDefault,
      accountLabel: googleAccounts.label,
      accountStatus: googleAccounts.status,
    })
    .from(calendarSources)
    .leftJoin(googleAccounts, eq(calendarSources.accountId, googleAccounts.id))
    .orderBy(asc(calendarSources.createdAt));
  return rows;
}

/** Fetches a private iCal link server-side (cached for 10 minutes). The URL itself is never logged or returned. */
async function icsText(sourceId: string): Promise<string> {
  const cached = icsCache.get(sourceId);
  if (cached && Date.now() - cached.at < ICS_CACHE_MS) return cached.text;
  const [row] = await getDb().select({ encryptedUrl: calendarSources.encryptedUrl }).from(calendarSources).where(eq(calendarSources.id, sourceId)).limit(1);
  if (!row?.encryptedUrl) throw new IcsFetchError("failed");
  const text = await fetchIcs(decryptToken(row.encryptedUrl, key()));
  icsCache.set(sourceId, { at: Date.now(), text });
  return text;
}

let hub: CalendarHub | undefined;

export function getCalendarHub(): CalendarHub {
  hub ??= createCalendarHub({ sources: listSources, google: clientFor, icsText, defaultZone: DEFAULT_TIME_ZONE });
  return hub;
}

/** Adds a read-only calendar from a private iCal link. Checks it fetches and parses before saving; stores the URL encrypted. */
export async function addIcsSource(rawUrl: string, label: string): Promise<Source> {
  const url = normaliseIcsUrl(rawUrl);
  if (!url) throw new IcsFetchError("blocked_address");
  const text = await fetchIcs(url);
  const db = getDb();
  const count = (await db.select({ id: calendarSources.id }).from(calendarSources)).length;
  const [row] = await db
    .insert(calendarSources)
    .values({ kind: "ics", label, color: pickColor(count), enabled: true, canWrite: false, encryptedUrl: encryptToken(url, key()) })
    .returning({ id: calendarSources.id });
  icsCache.set(row!.id, { at: Date.now(), text });
  return (await listSources()).find((s) => s.id === row!.id)!;
}

export async function updateSource(id: string, patch: Partial<Pick<Source, "label" | "color" | "enabled" | "isDefault">>): Promise<boolean> {
  const db = getDb();
  if (patch.isDefault) await db.update(calendarSources).set({ isDefault: false });
  const rows = await db.update(calendarSources).set(patch).where(eq(calendarSources.id, id)).returning({ id: calendarSources.id });
  return rows.length > 0;
}

/** Removes an iCal source. Google calendars are switched off instead (they come back on the next sync). */
export async function removeIcsSource(id: string): Promise<boolean> {
  icsCache.delete(id);
  const rows = await getDb()
    .delete(calendarSources)
    .where(and(eq(calendarSources.id, id), eq(calendarSources.kind, "ics")))
    .returning({ id: calendarSources.id });
  return rows.length > 0;
}

export { IcsFetchError } from "./fetch-ics";
export { listAccounts, removeAccount, renameAccount, saveAccount, syncAccountCalendars, type AccountView } from "./accounts";
export type { Source, SourcedEvent } from "./hub";

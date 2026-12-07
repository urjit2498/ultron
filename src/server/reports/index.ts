import "server-only";
import { and, eq, gte } from "drizzle-orm";
import { addDays, DEFAULT_TIME_ZONE, dayRange, localDate } from "@/lib/time";
import { getDb } from "@/server/db/client";
import { conversations, memories } from "@/server/db/schema";
import { getCalendarAccess } from "@/server/integrations/google-calendar";
import { connectionState } from "@/server/integrations/google/connection";
import type { ModelProvider } from "@/server/providers/types";
import { getSetting } from "@/server/settings/store";
import { createBriefingService, type BriefingFacts } from "./briefing";
import { dbReportStore } from "./store";

async function gather(): Promise<BriefingFacts> {
  const connected = (await connectionState("google_calendar").catch(() => null))?.state === "connected";
  const calendar = getCalendarAccess();
  const timeZone = connected ? await calendar.timeZone().catch(() => DEFAULT_TIME_ZONE) : DEFAULT_TIME_ZONE;
  const date = localDate(new Date(), timeZone);

  let agenda: BriefingFacts["agenda"] = null;
  let tomorrow: BriefingFacts["tomorrow"] = null;
  if (connected) {
    try {
      agenda = (await calendar.client.listEvents(dayRange(date, timeZone), timeZone)).map(({ title, start, end, allDay, location }) => ({ title, start, end, allDay, location }));
      tomorrow = (await calendar.client.listEvents(dayRange(addDays(date, 1), timeZone), timeZone)).map(({ title, start, allDay }) => ({ title, start, allDay }));
    } catch {
      agenda = tomorrow = null;
    }
  }

  const db = getDb();
  const { start } = dayRange(date, timeZone);
  const [todays, pending, known, profile] = await Promise.all([
    db.select({ title: conversations.title }).from(conversations).where(gte(conversations.updatedAt, start)),
    db.select({ id: memories.id }).from(memories).where(eq(memories.status, "pending")),
    db.select({ content: memories.content }).from(memories).where(and(eq(memories.status, "active"), eq(memories.pinned, true))),
    getSetting("profile").catch(() => null),
  ]);

  return {
    date,
    timeZone,
    ownerName: profile?.name || null,
    agenda,
    tomorrow,
    conversations: todays.map((c) => c.title).filter((t): t is string => !!t),
    pendingSuggestions: pending.length,
    memories: known.map((m) => m.content),
  };
}

export function getBriefingService(provider: ModelProvider) {
  return createBriefingService({ provider, reports: dbReportStore, gather });
}

export { dbReportStore, dbVideoStore } from "./store";
export type { Report, SavedVideo } from "./store";

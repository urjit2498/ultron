import "server-only";
import { DEFAULT_TIME_ZONE } from "@/lib/time";
import { ConnectionError, getAccessToken } from "@/server/integrations/google/connection";
import { GOOGLE_SCOPES } from "@/server/integrations/google/oauth";
import type { CalendarAccess } from "@/server/tools/builtin/calendar";
import { createCalendarClient } from "./client";

let cachedZone: { value: string; at: number } | null = null;

/** Calendar access backed by the stored Google connection. */
export function getCalendarAccess(): CalendarAccess & { requireWrite: () => Promise<void> } {
  const client = createCalendarClient((write) => getAccessToken("google_calendar", write ? GOOGLE_SCOPES.calendarWrite : GOOGLE_SCOPES.calendarRead));
  return {
    client,
    // The calendar's own zone (cached for an hour); Asia/Kolkata if Google doesn't say.
    async timeZone() {
      if (cachedZone && Date.now() - cachedZone.at < 3_600_000) return cachedZone.value;
      const value = (await client.timeZone().catch((error: unknown) => {
        if (error instanceof ConnectionError) throw error;
        return DEFAULT_TIME_ZONE;
      })) || DEFAULT_TIME_ZONE;
      cachedZone = { value, at: Date.now() };
      return value;
    },
    async requireWrite() {
      await getAccessToken("google_calendar", GOOGLE_SCOPES.calendarWrite);
    },
  };
}

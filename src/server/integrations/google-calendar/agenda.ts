import "server-only";
import { dayRange, instantToLocal, localDate } from "@/lib/time";
import { connectionState } from "@/server/integrations/google/connection";
import { GOOGLE_SCOPES } from "@/server/integrations/google/oauth";
import { calendarProblem } from "@/server/tools/builtin/calendar";
import type { CalendarEvent } from "./client";
import { getCalendarAccess } from ".";

export type Agenda =
  | { status: "connected"; canWrite: boolean; timeZone: string; today: string; events: CalendarEvent[]; next: CalendarEvent | null }
  | { status: "not_connected" | "reconnect_needed" | "not_configured" }
  | { status: "error"; hint: string };

/** Events from today for `days` days, with the connection status the UI needs. Never throws. */
export async function loadAgenda(days = 1): Promise<Agenda> {
  try {
    const state = await connectionState("google_calendar");
    if (state.state !== "connected") return { status: state.state };
    const calendar = getCalendarAccess();
    const timeZone = await calendar.timeZone();
    const today = localDate(new Date(), timeZone);
    const events = await calendar.client.listEvents(dayRange(today, timeZone, days), timeZone);
    const nowLocal = instantToLocal(new Date(), timeZone);
    const next = events.find((e) => !e.allDay && e.end > nowLocal) ?? null;
    return { status: "connected", canWrite: state.scopes.includes(GOOGLE_SCOPES.calendarWrite), timeZone, today, events, next };
  } catch (error) {
    const problem = calendarProblem(error);
    if (problem.error === "calendar_reconnect_needed") return { status: "reconnect_needed" };
    return { status: "error", hint: problem.hint };
  }
}

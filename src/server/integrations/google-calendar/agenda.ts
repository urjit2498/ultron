import "server-only";
import { dayRange, instantToLocal, localDate } from "@/lib/time";
import { getCalendarHub, type Source, type SourcedEvent } from "@/server/calendars";
import type { SourceProblem } from "@/server/calendars/hub";
import { calendarProblem } from "@/server/tools/builtin/calendar";

export type Agenda =
  | {
      status: "connected";
      canWrite: boolean;
      timeZone: string;
      today: string;
      events: SourcedEvent[];
      next: SourcedEvent | null;
      sources: Source[];
      problems: SourceProblem[];
    }
  | { status: "not_connected" | "reconnect_needed" | "not_configured" }
  | { status: "error"; hint: string };

/** Events from today for `days` days across every enabled calendar, with what the UI needs. Never throws. */
export async function loadAgenda(days = 1): Promise<Agenda> {
  try {
    const hub = getCalendarHub();
    const sources = await hub.sources();
    if (!sources.length) return { status: "not_connected" };
    const usable = sources.filter((s) => s.kind === "ics" || s.accountStatus === "connected");
    if (!usable.length) return { status: "reconnect_needed" };
    const timeZone = await hub.timeZone();
    const today = localDate(new Date(), timeZone);
    const { events, problems } = await hub.events(dayRange(today, timeZone, days), timeZone);
    const nowLocal = instantToLocal(new Date(), timeZone);
    const next = events.find((e) => !e.allDay && e.end > nowLocal) ?? null;
    return { status: "connected", canWrite: sources.some((s) => s.enabled && s.canWrite), timeZone, today, events, next, sources, problems };
  } catch (error) {
    const problem = calendarProblem(error);
    if (problem.error === "calendar_reconnect_needed") return { status: "reconnect_needed" };
    if (problem.error === "calendar_not_configured") return { status: "not_configured" };
    return { status: "error", hint: problem.hint };
  }
}

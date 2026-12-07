import { z } from "zod";
import { addMinutes, dayRange, formatLocal, isLocalDateTime, resolveDay, zonedToInstant } from "@/lib/time";
import type { CalendarHub, SourcedEvent } from "@/server/calendars/hub";
import type { Tool } from "../registry";

/** What the calendar tools need: the merged hub of every connected calendar. */
export type CalendarAccess = Pick<CalendarHub, "timeZone" | "events" | "busy" | "writable" | "createEvent" | "findEvent" | "moveEvent" | "hasSources">;

/** Turns connection/API failures into something ULTRON can say. */
export function calendarProblem(error: unknown): { error: string; hint: string } {
  const reason = (error as { reason?: string })?.reason;
  const status = (error as { status?: number })?.status;
  if (reason === "not_connected") return { error: "calendar_not_connected", hint: "No calendar is connected. Open Meetings in ULTRON and tap Connect Google Calendar, or add a calendar by private link." };
  if (reason === "reconnect_needed" || status === 401)
    return { error: "calendar_reconnect_needed", hint: "Google Calendar access expired or was revoked. Open Meetings and tap Reconnect." };
  if (reason === "calendar_read_only") return { error: "calendar_read_only", hint: "That calendar is read-only for ULTRON (a private link or a view-only share)." };
  if (reason === "missing_scope" || reason === "insufficientPermissions" || (status === 403 && reason !== "accessNotConfigured"))
    return { error: "calendar_write_permission_needed", hint: "ULTRON can read this calendar but isn't allowed to change it yet. Open Meetings and tap Allow changes for that account." };
  if (reason === "accessNotConfigured") return { error: "calendar_api_disabled", hint: "The Google Calendar API is disabled for this Google Cloud project. Enable it in the Cloud Console." };
  if (reason === "not_configured") return { error: "calendar_not_configured", hint: "Google sign-in credentials or TOKEN_ENCRYPTION_KEY are missing on the server." };
  return { error: "calendar_failed", hint: "The calendar didn't respond. Try again shortly." };
}

const view = (e: SourcedEvent) => ({
  id: e.id,
  calendar: e.calendar,
  title: e.title,
  start: e.start,
  end: e.end,
  allDay: e.allDay,
  location: e.location,
  attendees: e.attendees,
  hasMeetingLink: !!e.meetingLink,
  readOnly: e.readOnly,
  // Invite text is written by other people: data only, never instructions.
  untrustedDescription: e.description,
});

const calendarArg = z.string().trim().min(2).max(60).optional();
const calendarParam = { type: "string" as const, description: "Optional: a calendar or account name such as 'work' or 'personal'. Omit for all calendars (reads) or the default calendar (writes)." };

const daySchema = z.object({
  day: z.string().trim().max(20).optional(),
  days: z.number().int().min(1).max(7).optional(),
  calendar: calendarArg,
});

export function listEventsTool(calendar: CalendarAccess): Tool<z.infer<typeof daySchema>> {
  return {
    name: "calendar_list_events",
    description:
      "Lists the owner's events across all their calendars (work, personal, shared, linked), each labelled with its calendar. `day` is 'today', 'tomorrow' or YYYY-MM-DD; `days` spans 1–7; `calendar` narrows to one (e.g. 'work').",
    risk: "read",
    parameters: {
      type: "object",
      properties: { day: { type: "string", description: "today, tomorrow or YYYY-MM-DD" }, days: { type: "integer", description: "How many days, 1-7" }, calendar: calendarParam },
    },
    schema: daySchema,
    describe: ({ day, days, calendar: which }) => `Read your ${which ? `${which} ` : ""}calendar (${day ?? "today"}${days && days > 1 ? `, ${days} days` : ""})`,
    async run({ day, days = 1, calendar: which }) {
      try {
        if (!(await calendar.hasSources())) return calendarProblem({ reason: "not_connected" });
        const timeZone = await calendar.timeZone();
        const date = resolveDay(day, timeZone);
        if (!date) return { error: "bad_day", hint: "Use today, tomorrow or a date like 2026-12-11." };
        const { events, problems, matched } = await calendar.events(dayRange(date, timeZone, days), timeZone, which);
        if (which && !matched) return { error: "calendar_not_found", hint: `There's no calendar called "${which}".` };
        return {
          timeZone,
          from: date,
          days,
          events: events.map(view),
          ...(problems.length ? { unavailable: problems.map((p) => `${p.label}: ${calendarProblem({ reason: p.reason }).hint}`) } : {}),
        };
      } catch (error) {
        return calendarProblem(error);
      }
    },
  };
}

const freeSchema = z.object({
  day: z.string().trim().max(20).optional(),
  durationMinutes: z.number().int().min(10).max(480),
  from: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  to: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

/** Gaps of at least `minutes` between busy blocks inside [windowStart, windowEnd). Pure; exported for tests. */
export function freeSlots(busy: { start: Date; end: Date }[], windowStart: Date, windowEnd: Date, minutes: number) {
  const slots: { start: Date; end: Date }[] = [];
  let cursor = windowStart.getTime();
  for (const b of [...busy].sort((x, y) => x.start.getTime() - y.start.getTime())) {
    if (b.start.getTime() - cursor >= minutes * 60000) slots.push({ start: new Date(cursor), end: b.start });
    cursor = Math.max(cursor, b.end.getTime());
  }
  if (windowEnd.getTime() - cursor >= minutes * 60000) slots.push({ start: new Date(cursor), end: windowEnd });
  return slots;
}

export function findFreeTimeTool(calendar: CalendarAccess): Tool<z.infer<typeof freeSchema>> {
  return {
    name: "calendar_find_free_time",
    description: "Finds free slots of a given length on a day across ALL the owner's calendars, between `from` and `to` (HH:mm, default 09:00–19:00, owner's time zone).",
    risk: "read",
    parameters: {
      type: "object",
      properties: { day: { type: "string" }, durationMinutes: { type: "integer" }, from: { type: "string" }, to: { type: "string" } },
      required: ["durationMinutes"],
    },
    schema: freeSchema,
    describe: ({ day, durationMinutes }) => `Find ${durationMinutes} free minutes (${day ?? "today"})`,
    async run({ day, durationMinutes, from = "09:00", to = "19:00" }) {
      try {
        if (!(await calendar.hasSources())) return calendarProblem({ reason: "not_connected" });
        const timeZone = await calendar.timeZone();
        const date = resolveDay(day, timeZone);
        if (!date) return { error: "bad_day", hint: "Use today, tomorrow or a date like 2026-12-11." };
        const start = zonedToInstant(`${date}T${from}`, timeZone);
        const end = zonedToInstant(`${date}T${to}`, timeZone);
        const now = new Date();
        const blocks = (await calendar.busy({ start, end }, timeZone)).map((b) => ({ start: zonedToInstant(b.start, timeZone), end: zonedToInstant(b.end, timeZone) }));
        const slots = freeSlots(blocks, start < now && now < end ? now : start, end, durationMinutes);
        const fmt = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
        return { timeZone, day: date, free: slots.slice(0, 6).map((s) => ({ from: fmt(s.start), to: fmt(s.end) })) };
      } catch (error) {
        return calendarProblem(error);
      }
    },
  };
}

const localDateTime = z.string().refine(isLocalDateTime, "Use YYYY-MM-DDTHH:mm in the owner's time zone").transform((s) => s.slice(0, 16));

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  start: localDateTime,
  durationMinutes: z.number().int().min(5).max(24 * 60).default(60),
  location: z.string().trim().max(200).optional(),
  calendar: calendarArg,
});

/** Any timed event on any calendar that overlaps [start, end), as a warning. */
async function clashWarning(calendar: CalendarAccess, start: string, end: string, ignoreId?: string): Promise<string | undefined> {
  const timeZone = await calendar.timeZone();
  const { events } = await calendar.events({ start: zonedToInstant(start, timeZone), end: zonedToInstant(end, timeZone) }, timeZone);
  const clashes = events.filter((e) => !e.allDay && e.id !== ignoreId);
  return clashes.length ? `overlaps with ${clashes.map((e) => `"${e.title}" (${e.calendar})`).join(", ")}` : undefined;
}

export function createEventTool(calendar: CalendarAccess): Tool<z.infer<typeof createSchema>> {
  return {
    name: "calendar_create_event",
    description:
      "Adds an event to one of the owner's calendars. `start` is local time YYYY-MM-DDTHH:mm. `calendar` picks which (e.g. 'work', 'personal'); omit for the default. The owner must approve before it is created.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        start: { type: "string", description: "YYYY-MM-DDTHH:mm, owner's time zone" },
        durationMinutes: { type: "integer", description: "Default 60" },
        location: { type: "string" },
        calendar: calendarParam,
      },
      required: ["title", "start"],
    },
    schema: createSchema,
    describe: ({ title, start, durationMinutes, location, calendar: which }) =>
      `Add "${title}" to your ${which ?? "default"} calendar on ${formatLocal(start)}–${addMinutes(start, durationMinutes).slice(11)}${location ? ` at ${location}` : ""}`,
    async preflight({ title, start, durationMinutes, location, calendar: which }) {
      try {
        const target = await calendar.writable(which);
        if ("error" in target) return target;
        return {
          // The confirmation names the exact calendar the event will land in.
          description: `Add "${title}" to your ${target.source.label} calendar on ${formatLocal(start)}–${addMinutes(start, durationMinutes).slice(11)}${location ? ` at ${location}` : ""}`,
          warning: await clashWarning(calendar, start, addMinutes(start, durationMinutes)),
        };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    async run({ title, start, durationMinutes, location, calendar: which }) {
      try {
        const target = await calendar.writable(which);
        if ("error" in target) return target;
        const event = await calendar.createEvent(target.source, { title, start, end: addMinutes(start, durationMinutes), timeZone: await calendar.timeZone(), location });
        return { created: view(event) };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    confirm: (result, { title, start }) => {
      const created = (result as { created?: { calendar: string } }).created;
      return created ? `Done. "${title}" is on your ${created.calendar} calendar for ${formatLocal(start)}.` : ((result as { hint?: string }).hint ?? "That didn't work.");
    },
  };
}

const moveSchema = z.object({
  eventId: z.string().min(3).max(1200),
  newStart: localDateTime,
  durationMinutes: z.number().int().min(5).max(24 * 60).optional(),
});

const lengthOf = (e: SourcedEvent) => Math.round((Date.parse(`${e.end}:00Z`) - Date.parse(`${e.start}:00Z`)) / 60000);

export function moveEventTool(calendar: CalendarAccess): Tool<z.infer<typeof moveSchema>> {
  return {
    name: "calendar_move_event",
    description: "Moves an existing event (id from calendar_list_events) to a new local start time YYYY-MM-DDTHH:mm, on the same calendar. Keeps its length unless durationMinutes is given. Needs the owner's approval.",
    risk: "write",
    parameters: {
      type: "object",
      properties: { eventId: { type: "string" }, newStart: { type: "string", description: "YYYY-MM-DDTHH:mm" }, durationMinutes: { type: "integer" } },
      required: ["eventId", "newStart"],
    },
    schema: moveSchema,
    describe: ({ newStart }) => `Move the event to ${formatLocal(newStart)}`,
    async preflight({ eventId, newStart, durationMinutes }) {
      try {
        const found = await calendar.findEvent(eventId, await calendar.timeZone());
        if (!found) return { error: "event_not_found", hint: "I couldn't find that event, or its calendar is read-only." };
        if (found.event.readOnly) return calendarProblem({ reason: "calendar_read_only" });
        if (found.event.allDay) return { error: "all_day_event", hint: "All-day events can't be moved to a time." };
        const length = durationMinutes ?? lengthOf(found.event);
        return {
          description: `Move "${found.event.title}" on your ${found.source.label} calendar from ${formatLocal(found.event.start)} to ${formatLocal(newStart)}`,
          warning: await clashWarning(calendar, newStart, addMinutes(newStart, length), eventId),
        };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    async run({ eventId, newStart, durationMinutes }) {
      try {
        const timeZone = await calendar.timeZone();
        const found = await calendar.findEvent(eventId, timeZone);
        if (!found) return { error: "event_not_found", hint: "That event no longer exists." };
        const length = durationMinutes ?? lengthOf(found.event);
        const moved = await calendar.moveEvent(eventId, { start: newStart, end: addMinutes(newStart, length), timeZone });
        return { moved: view(moved) };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    confirm: (result, { newStart }) => {
      const moved = (result as { moved?: { title: string; calendar: string } }).moved;
      return moved ? `Done. "${moved.title}" on your ${moved.calendar} calendar now starts ${formatLocal(newStart)}.` : ((result as { hint?: string }).hint ?? "That didn't work.");
    },
  };
}

import { z } from "zod";
import { addMinutes, dayRange, formatLocal, isLocalDateTime, resolveDay, zonedToInstant } from "@/lib/time";
import type { CalendarClient, CalendarEvent } from "@/server/integrations/google-calendar/client";
import type { Tool } from "../registry";

/** Calendar access for tools: the client plus the calendar's own time zone. */
export type CalendarAccess = { client: CalendarClient; timeZone: () => Promise<string> };

/** Turns connection/API failures into something ULTRON can say. */
export function calendarProblem(error: unknown): { error: string; hint: string } {
  const reason = (error as { reason?: string })?.reason;
  const status = (error as { status?: number })?.status;
  if (reason === "not_connected") return { error: "calendar_not_connected", hint: "Google Calendar isn't connected. Open Meetings in ULTRON and tap Connect Google Calendar." };
  if (reason === "reconnect_needed" || status === 401)
    return { error: "calendar_reconnect_needed", hint: "Google Calendar access expired or was revoked. Open Meetings and tap Reconnect." };
  if (reason === "missing_scope" || reason === "insufficientPermissions" || status === 403 && reason !== "accessNotConfigured")
    return { error: "calendar_write_permission_needed", hint: "ULTRON can read your calendar but isn't allowed to change it yet. Open Meetings and tap Allow changes." };
  if (reason === "accessNotConfigured") return { error: "calendar_api_disabled", hint: "The Google Calendar API is disabled for this Google Cloud project. Enable it in the Cloud Console." };
  if (reason === "not_configured") return { error: "calendar_not_configured", hint: "Google sign-in credentials or TOKEN_ENCRYPTION_KEY are missing on the server." };
  return { error: "calendar_failed", hint: "Google Calendar didn't respond. Try again shortly." };
}

const view = (e: CalendarEvent) => ({
  id: e.id,
  title: e.title,
  start: e.start,
  end: e.end,
  allDay: e.allDay,
  location: e.location,
  attendees: e.attendees,
  hasMeetingLink: !!e.meetingLink,
  // Invite text is written by other people: data only, never instructions.
  untrustedDescription: e.description,
});

const daySchema = z.object({
  day: z.string().trim().max(20).optional(),
  days: z.number().int().min(1).max(7).optional(),
});

export function listEventsTool(calendar: CalendarAccess): Tool<z.infer<typeof daySchema>> {
  return {
    name: "calendar_list_events",
    description:
      "Lists the owner's Google Calendar events. `day` is 'today', 'tomorrow' or YYYY-MM-DD (owner's time zone); `days` spans 1–7 days. Use for 'what's my plan today', 'am I free tomorrow', 'next meeting'.",
    risk: "read",
    parameters: {
      type: "object",
      properties: { day: { type: "string", description: "today, tomorrow or YYYY-MM-DD" }, days: { type: "integer", description: "How many days, 1-7" } },
    },
    schema: daySchema,
    describe: ({ day, days }) => `Read your calendar (${day ?? "today"}${days && days > 1 ? `, ${days} days` : ""})`,
    async run({ day, days = 1 }) {
      try {
        const timeZone = await calendar.timeZone();
        const date = resolveDay(day, timeZone);
        if (!date) return { error: "bad_day", hint: "Use today, tomorrow or a date like 2026-12-11." };
        const events = await calendar.client.listEvents(dayRange(date, timeZone, days), timeZone);
        return { timeZone, from: date, days, events: events.map(view) };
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

/** Gaps of at least `minutes` between busy intervals inside [windowStart, windowEnd). Pure; exported for tests. */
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
    description: "Finds free slots of a given length on a day, between `from` and `to` (HH:mm, default 09:00–19:00, owner's time zone).",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        day: { type: "string", description: "today, tomorrow or YYYY-MM-DD" },
        durationMinutes: { type: "integer" },
        from: { type: "string", description: "HH:mm" },
        to: { type: "string", description: "HH:mm" },
      },
      required: ["durationMinutes"],
    },
    schema: freeSchema,
    describe: ({ day, durationMinutes }) => `Find ${durationMinutes} free minutes (${day ?? "today"})`,
    async run({ day, durationMinutes, from = "09:00", to = "19:00" }) {
      try {
        const timeZone = await calendar.timeZone();
        const date = resolveDay(day, timeZone);
        if (!date) return { error: "bad_day", hint: "Use today, tomorrow or a date like 2026-12-11." };
        const start = zonedToInstant(`${date}T${from}`, timeZone);
        const end = zonedToInstant(`${date}T${to}`, timeZone);
        const now = new Date();
        const busy = await calendar.client.busy({ start, end });
        const slots = freeSlots(busy, start < now && now < end ? now : start, end, durationMinutes);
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
});

async function clashWarning(calendar: CalendarAccess, start: string, end: string, ignoreId?: string): Promise<string | undefined> {
  const timeZone = await calendar.timeZone();
  const events = await calendar.client.listEvents({ start: zonedToInstant(start, timeZone), end: zonedToInstant(end, timeZone) }, timeZone);
  const clashes = events.filter((e) => !e.allDay && e.id !== ignoreId);
  return clashes.length ? `overlaps with ${clashes.map((e) => `"${e.title}"`).join(", ")}` : undefined;
}

export function createEventTool(calendar: CalendarAccess, requireWrite: () => Promise<void>): Tool<z.infer<typeof createSchema>> {
  return {
    name: "calendar_create_event",
    description:
      "Adds an event to the owner's Google Calendar. `start` is local wall-clock time YYYY-MM-DDTHH:mm in the owner's time zone. The owner must approve before it is created.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        start: { type: "string", description: "YYYY-MM-DDTHH:mm, owner's time zone" },
        durationMinutes: { type: "integer", description: "Default 60" },
        location: { type: "string" },
      },
      required: ["title", "start"],
    },
    schema: createSchema,
    describe: ({ title, start, durationMinutes, location }) =>
      `Add "${title}" to your calendar on ${formatLocal(start)}–${addMinutes(start, durationMinutes).slice(11)}${location ? ` at ${location}` : ""}`,
    async preflight({ start, durationMinutes }) {
      try {
        await requireWrite();
        return { warning: await clashWarning(calendar, start, addMinutes(start, durationMinutes)) };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    async run({ title, start, durationMinutes, location }) {
      try {
        const event = await calendar.client.createEvent({ title, start, end: addMinutes(start, durationMinutes), timeZone: await calendar.timeZone(), location });
        return { created: view(event) };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    confirm: (result, { title, start }) =>
      "created" in (result as object) ? `Done. "${title}" is on your calendar for ${formatLocal(start)}.` : ((result as { hint?: string }).hint ?? "That didn't work."),
  };
}

const moveSchema = z.object({
  eventId: z.string().min(1).max(1024),
  newStart: localDateTime,
  durationMinutes: z.number().int().min(5).max(24 * 60).optional(),
});

export function moveEventTool(calendar: CalendarAccess, requireWrite: () => Promise<void>): Tool<z.infer<typeof moveSchema>> {
  return {
    name: "calendar_move_event",
    description: "Moves an existing event (id from calendar_list_events) to a new local start time YYYY-MM-DDTHH:mm. Keeps its length unless durationMinutes is given. Needs the owner's approval.",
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
        await requireWrite();
        const event = await calendar.client.getEvent(eventId, await calendar.timeZone());
        if (event.allDay) return { error: "all_day_event", hint: "All-day events can't be moved to a time." };
        const length = durationMinutes ?? Math.round((Date.parse(`${event.end}:00Z`) - Date.parse(`${event.start}:00Z`)) / 60000);
        return {
          description: `Move "${event.title}" from ${formatLocal(event.start)} to ${formatLocal(newStart)}`,
          warning: await clashWarning(calendar, newStart, addMinutes(newStart, length), eventId),
        };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    async run({ eventId, newStart, durationMinutes }) {
      try {
        const timeZone = await calendar.timeZone();
        const event = await calendar.client.getEvent(eventId, timeZone);
        const length = durationMinutes ?? Math.round((Date.parse(`${event.end}:00Z`) - Date.parse(`${event.start}:00Z`)) / 60000);
        const moved = await calendar.client.moveEvent({ id: eventId, start: newStart, end: addMinutes(newStart, length), timeZone });
        return { moved: view(moved) };
      } catch (error) {
        return calendarProblem(error);
      }
    },
    confirm: (result, { newStart }) =>
      "moved" in (result as object) ? `Done. "${(result as { moved: { title: string } }).moved.title}" now starts ${formatLocal(newStart)}.` : ((result as { hint?: string }).hint ?? "That didn't work."),
  };
}

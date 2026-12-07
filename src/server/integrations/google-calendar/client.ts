// Google Calendar REST v3 over fetch, for the primary calendar.

const BASE = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 10_000;

export type CalendarEvent = {
  id: string;
  title: string;
  /** Local wall-clock "YYYY-MM-DDTHH:mm" in the calendar's zone, or "YYYY-MM-DD" for all-day events. */
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  attendees: number;
  meetingLink: string | null;
  /** Untrusted text from the invite; shown to the model as data only. */
  description: string | null;
};

export class CalendarApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Google's reason, e.g. "accessNotConfigured" when the Calendar API isn't enabled. */
    readonly reason: string | null,
  ) {
    super(message);
    this.name = "CalendarApiError";
  }
}

type RawEvent = {
  id: string;
  status?: string;
  summary?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  location?: string;
  attendees?: unknown[];
  hangoutLink?: string;
  description?: string;
};

/** Google returns dateTime with an offset in the requested zone; keep the wall-clock part. */
function toLocal(t?: { date?: string; dateTime?: string }): string {
  if (t?.date) return t.date;
  return (t?.dateTime ?? "").slice(0, 16);
}

export function mapEvent(e: RawEvent): CalendarEvent {
  return {
    id: e.id,
    title: (e.summary ?? "(no title)").slice(0, 200),
    start: toLocal(e.start),
    end: toLocal(e.end),
    allDay: !!e.start?.date,
    location: e.location?.slice(0, 200) ?? null,
    attendees: e.attendees?.length ?? 0,
    meetingLink: e.hangoutLink ?? null,
    description: e.description ? e.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) : null,
  };
}

export type CalendarListEntry = { id: string; name: string; color: string | null; canWrite: boolean; primary: boolean; selected: boolean };

export function createCalendarClient(getToken: (write: boolean) => Promise<string>, fetchImpl: typeof fetch = fetch) {
  async function call<T>(path: string, init: RequestInit & { write?: boolean } = {}): Promise<T> {
    const { write = false, ...rest } = init;
    const token = await getToken(write);
    const response = await fetchImpl(`${BASE}${path}`, {
      ...rest,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...rest.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
      throw new CalendarApiError(body?.error?.message ?? `Calendar request failed (${response.status})`, response.status, body?.error?.errors?.[0]?.reason ?? null);
    }
    return (await response.json()) as T;
  }

  const cal = (calendarId: string) => `/calendars/${encodeURIComponent(calendarId)}`;

  return {
    async timeZone(calendarId = "primary"): Promise<string> {
      return (await call<{ timeZone?: string }>(cal(calendarId))).timeZone ?? "UTC";
    },

    /** The primary calendar's id, which is the account's email address. */
    async primaryId(): Promise<string> {
      return (await call<{ id: string }>("/calendars/primary")).id;
    },

    /** Every calendar the account can see, including ones other people shared into it. */
    async calendarList(): Promise<CalendarListEntry[]> {
      const body = await call<{ items?: { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; accessRole?: string; primary?: boolean; selected?: boolean }[] }>(
        "/users/me/calendarList?minAccessRole=reader&maxResults=250",
      );
      return (body.items ?? []).map((c) => ({
        id: c.id,
        name: c.summaryOverride ?? c.summary ?? c.id,
        color: c.backgroundColor ?? null,
        canWrite: c.accessRole === "owner" || c.accessRole === "writer",
        primary: !!c.primary,
        selected: !!c.selected,
      }));
    },

    async listEvents(range: { start: Date; end: Date }, timeZone: string, calendarId = "primary"): Promise<CalendarEvent[]> {
      const params = new URLSearchParams({
        timeMin: range.start.toISOString(),
        timeMax: range.end.toISOString(),
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "50",
        timeZone,
      });
      const body = await call<{ items?: RawEvent[] }>(`${cal(calendarId)}/events?${params}`);
      return (body.items ?? []).filter((e) => e.status !== "cancelled").map(mapEvent);
    },

    async getEvent(id: string, timeZone: string, calendarId = "primary"): Promise<CalendarEvent> {
      return mapEvent(await call<RawEvent>(`${cal(calendarId)}/events/${encodeURIComponent(id)}?timeZone=${encodeURIComponent(timeZone)}`));
    },

    /** Busy intervals on the primary calendar as instants. */
    async busy(range: { start: Date; end: Date }): Promise<{ start: Date; end: Date }[]> {
      const body = await call<{ calendars?: { primary?: { busy?: { start: string; end: string }[] } } }>("/freeBusy", {
        method: "POST",
        body: JSON.stringify({ timeMin: range.start.toISOString(), timeMax: range.end.toISOString(), items: [{ id: "primary" }] }),
      });
      return (body.calendars?.primary?.busy ?? []).map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
    },

    async createEvent(input: { title: string; start: string; end: string; timeZone: string; location?: string; calendarId?: string }): Promise<CalendarEvent> {
      const raw = await call<RawEvent>(`${cal(input.calendarId ?? "primary")}/events?timeZone=${encodeURIComponent(input.timeZone)}`, {
        method: "POST",
        write: true,
        body: JSON.stringify({
          summary: input.title,
          location: input.location,
          start: { dateTime: `${input.start}:00`, timeZone: input.timeZone },
          end: { dateTime: `${input.end}:00`, timeZone: input.timeZone },
        }),
      });
      return mapEvent(raw);
    },

    async moveEvent(input: { id: string; start: string; end: string; timeZone: string; calendarId?: string }): Promise<CalendarEvent> {
      const raw = await call<RawEvent>(`${cal(input.calendarId ?? "primary")}/events/${encodeURIComponent(input.id)}?timeZone=${encodeURIComponent(input.timeZone)}`, {
        method: "PATCH",
        write: true,
        body: JSON.stringify({ start: { dateTime: `${input.start}:00`, timeZone: input.timeZone }, end: { dateTime: `${input.end}:00`, timeZone: input.timeZone } }),
      });
      return mapEvent(raw);
    },
  };
}

export type CalendarClient = ReturnType<typeof createCalendarClient>;

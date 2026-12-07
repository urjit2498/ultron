import { parseIcs } from "@/lib/ics";
import type { CalendarClient, CalendarEvent } from "@/server/integrations/google-calendar/client";

export type Source = {
  id: string;
  kind: "google" | "ics";
  accountId: string | null;
  calendarId: string | null;
  label: string;
  color: string;
  enabled: boolean;
  canWrite: boolean;
  isDefault: boolean;
  /** For Google sources: the connected account's label and status. */
  accountLabel: string | null;
  accountStatus: "connected" | "error" | "revoked" | null;
};

/** An event plus where it came from. `id` is "<sourceId>~<eventId>" so writes reach the right calendar. */
export type SourcedEvent = CalendarEvent & { sourceId: string; calendar: string; color: string; readOnly: boolean };

export type SourceProblem = { sourceId: string; label: string; reason: string };

export type HubDeps = {
  sources(): Promise<Source[]>;
  google(accountId: string): Pick<CalendarClient, "listEvents" | "getEvent" | "createEvent" | "moveEvent" | "timeZone">;
  icsText(sourceId: string): Promise<string>;
  defaultZone: string;
};

const SEP = "~";

/** Splits a composite event id. */
export function splitEventId(id: string): { sourceId: string; eventId: string } | null {
  const at = id.indexOf(SEP);
  return at > 0 ? { sourceId: id.slice(0, at), eventId: id.slice(at + 1) } : null;
}

/** Does `wanted` ("work", "personal", "Team calendar") name this source or its account? */
export function sourceMatches(source: Source, wanted: string): boolean {
  const w = wanted.trim().toLowerCase();
  if (!w) return true;
  return source.label.toLowerCase().includes(w) || (source.accountLabel?.toLowerCase().includes(w) ?? false);
}

function reasonOf(error: unknown): string {
  return (error as { reason?: string })?.reason ?? ((error as { status?: number })?.status === 401 ? "reconnect_needed" : "failed");
}

export function createCalendarHub(deps: HubDeps) {
  async function enabled(filter?: string) {
    return (await deps.sources()).filter((s) => s.enabled && (!filter || sourceMatches(s, filter)));
  }

  async function eventsOf(source: Source, range: { start: Date; end: Date }, timeZone: string): Promise<SourcedEvent[]> {
    const tag = (e: CalendarEvent): SourcedEvent => ({
      ...e,
      id: `${source.id}${SEP}${e.id}`,
      sourceId: source.id,
      calendar: source.label,
      color: source.color,
      readOnly: !source.canWrite,
    });
    if (source.kind === "ics") {
      return parseIcs(await deps.icsText(source.id), range.start, range.end, timeZone).map((e) =>
        tag({ id: e.uid, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, attendees: 0, meetingLink: null, description: e.description }),
      );
    }
    if (!source.accountId || !source.calendarId) return [];
    return (await deps.google(source.accountId).listEvents(range, timeZone, source.calendarId)).map(tag);
  }

  return {
    sources: () => deps.sources(),

    async hasSources(): Promise<boolean> {
      return (await deps.sources()).length > 0;
    },

    /** The owner's zone: the default calendar's zone when it's a Google calendar. */
    async timeZone(): Promise<string> {
      const all = await deps.sources();
      const main = all.find((s) => s.isDefault && s.kind === "google") ?? all.find((s) => s.kind === "google" && s.accountStatus === "connected");
      if (!main?.accountId) return deps.defaultZone;
      return deps
        .google(main.accountId)
        .timeZone(main.calendarId ?? "primary")
        .catch(() => deps.defaultZone);
    },

    /** Events from every enabled source (or those matching `filter`), merged in time order. One failing source never hides the rest. */
    async events(range: { start: Date; end: Date }, timeZone: string, filter?: string): Promise<{ events: SourcedEvent[]; problems: SourceProblem[]; matched: number }> {
      const sources = await enabled(filter);
      const results = await Promise.allSettled(sources.map((s) => eventsOf(s, range, timeZone)));
      const events: SourcedEvent[] = [];
      const problems: SourceProblem[] = [];
      results.forEach((r, i) => {
        const source = sources[i]!;
        if (r.status === "fulfilled") events.push(...r.value);
        else problems.push({ sourceId: source.id, label: source.label, reason: reasonOf(r.reason) });
      });
      events.sort((a, b) => a.start.localeCompare(b.start));
      // The same meeting often sits on two calendars (invited on work and personal, or a shared copy).
      // Show it once, preferring the copy ULTRON can edit, so it isn't listed twice or flagged as clashing with itself.
      const seen = new Map<string, number>();
      const merged: SourcedEvent[] = [];
      for (const e of events) {
        const k = `${e.title.trim().toLowerCase()}|${e.start}|${e.end}|${e.allDay}`;
        const at = seen.get(k);
        if (at === undefined) {
          seen.set(k, merged.length);
          merged.push(e);
        } else if (merged[at]!.readOnly && !e.readOnly) merged[at] = e;
      }
      return { events: merged, problems, matched: sources.length };
    },

    /** Busy intervals across all enabled calendars (all-day events don't block time). */
    async busy(range: { start: Date; end: Date }, timeZone: string): Promise<{ start: string; end: string; calendar: string; title: string }[]> {
      const { events } = await this.events(range, timeZone);
      return events.filter((e) => !e.allDay).map((e) => ({ start: e.start, end: e.end, calendar: e.calendar, title: e.title }));
    },

    /**
     * Which calendar a new event goes to: the one named (by calendar or account label), else the default.
     * Read-only calendars (iCal links, view-only shares) are never chosen.
     */
    async writable(wanted?: string): Promise<{ source: Source } | { error: string; hint: string }> {
      const all = (await deps.sources()).filter((s) => s.enabled);
      if (!all.length) return { error: "calendar_not_connected", hint: "No calendars are connected. Open Meetings in ULTRON to connect one." };
      const pool = wanted ? all.filter((s) => sourceMatches(s, wanted)) : all;
      if (wanted && !pool.length) return { error: "calendar_not_found", hint: `There's no calendar called "${wanted}". Your calendars: ${all.map((s) => s.label).join(", ")}.` };
      const choice = pool.find((s) => s.isDefault && s.canWrite) ?? pool.find((s) => s.canWrite && s.kind === "google");
      if (!choice) {
        const names = pool.map((s) => s.label).join(", ");
        return { error: "calendar_read_only", hint: `${names} ${pool.length === 1 ? "is" : "are"} read-only for ULTRON (a private link or a view-only share), so events can't be added there.` };
      }
      return { source: choice };
    },

    async createEvent(source: Source, input: { title: string; start: string; end: string; timeZone: string; location?: string }): Promise<SourcedEvent> {
      if (source.kind !== "google" || !source.accountId || !source.calendarId || !source.canWrite) throw Object.assign(new Error("read-only"), { reason: "calendar_read_only" });
      const e = await deps.google(source.accountId).createEvent({ ...input, calendarId: source.calendarId });
      return { ...e, id: `${source.id}${SEP}${e.id}`, sourceId: source.id, calendar: source.label, color: source.color, readOnly: false };
    },

    async findEvent(compositeId: string, timeZone: string): Promise<{ source: Source; event: SourcedEvent } | null> {
      const parts = splitEventId(compositeId);
      if (!parts) return null;
      const source = (await deps.sources()).find((s) => s.id === parts.sourceId);
      if (!source || source.kind !== "google" || !source.accountId || !source.calendarId) return null;
      const e = await deps.google(source.accountId).getEvent(parts.eventId, timeZone, source.calendarId);
      return { source, event: { ...e, id: compositeId, sourceId: source.id, calendar: source.label, color: source.color, readOnly: !source.canWrite } };
    },

    async moveEvent(compositeId: string, input: { start: string; end: string; timeZone: string }): Promise<SourcedEvent> {
      const parts = splitEventId(compositeId);
      const source = parts && (await deps.sources()).find((s) => s.id === parts.sourceId);
      if (!parts || !source?.accountId || !source.calendarId || !source.canWrite) throw Object.assign(new Error("read-only"), { reason: "calendar_read_only" });
      const e = await deps.google(source.accountId).moveEvent({ id: parts.eventId, ...input, calendarId: source.calendarId });
      return { ...e, id: compositeId, sourceId: source.id, calendar: source.label, color: source.color, readOnly: false };
    },
  };
}

export type CalendarHub = ReturnType<typeof createCalendarHub>;

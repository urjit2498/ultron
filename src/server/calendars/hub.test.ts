import { describe, expect, it, vi } from "vitest";
import type { CalendarEvent } from "@/server/integrations/google-calendar/client";
import { createCalendarHub, sourceMatches, splitEventId, type HubDeps, type Source } from "./hub";

const ev = (id: string, title: string, start: string, end: string): CalendarEvent => ({ id, title, start, end, allDay: false, location: null, attendees: 0, meetingLink: null, description: null });

const src = (over: Partial<Source> & Pick<Source, "id" | "label">): Source => ({
  kind: "google",
  accountId: null,
  calendarId: null,
  color: "#e5243b",
  enabled: true,
  canWrite: true,
  isDefault: false,
  accountLabel: null,
  accountStatus: "connected",
  ...over,
});

const ICS = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:ics-1", "DTSTART:20261211T090000Z", "DTEND:20261211T093000Z", "SUMMARY:Board sync", "END:VEVENT", "END:VCALENDAR"].join("\r\n");

/** Two Google accounts (personal, work) and a read-only iCal link; each account has its own fake client. */
function setup(overrides: { workRevoked?: boolean } = {}) {
  const sources: Source[] = [
    src({ id: "p1", label: "Personal", accountId: "acc-personal", calendarId: "me@gmail.com", accountLabel: "Personal", isDefault: true }),
    src({ id: "w1", label: "Work", accountId: "acc-work", calendarId: "me@york.ie", accountLabel: "Work", accountStatus: overrides.workRevoked ? "revoked" : "connected", color: "#4fb3e8" }),
    src({ id: "i1", label: "Board", kind: "ics", canWrite: false, color: "#3ccf91" }),
  ];
  const personal = {
    timeZone: vi.fn(async () => "Asia/Kolkata"),
    listEvents: vi.fn(async () => [ev("pe1", "Gym", "2026-12-11T07:00", "2026-12-11T08:00"), ev("dup", "Design review", "2026-12-11T16:00", "2026-12-11T17:00")]),
    getEvent: vi.fn(async (id: string) => ev(id, "Gym", "2026-12-11T07:00", "2026-12-11T08:00")),
    createEvent: vi.fn(async (i: { title: string; start: string; end: string }) => ev("newp", i.title, i.start, i.end)),
    moveEvent: vi.fn(async (i: { id: string; start: string; end: string }) => ev(i.id, "Gym", i.start, i.end)),
  };
  const work = {
    timeZone: vi.fn(async () => "Europe/Dublin"),
    listEvents: vi.fn(async () => {
      if (overrides.workRevoked) throw Object.assign(new Error("revoked"), { reason: "reconnect_needed" });
      return [ev("we1", "Standup", "2026-12-11T10:00", "2026-12-11T10:30"), ev("dup2", "Design review", "2026-12-11T16:00", "2026-12-11T17:00")];
    }),
    getEvent: vi.fn(async (id: string) => ev(id, "Standup", "2026-12-11T10:00", "2026-12-11T10:30")),
    createEvent: vi.fn(async (i: { title: string; start: string; end: string }) => ev("neww", i.title, i.start, i.end)),
    moveEvent: vi.fn(async (i: { id: string; start: string; end: string }) => ev(i.id, "Standup", i.start, i.end)),
  };
  const google = vi.fn((accountId: string) => (accountId === "acc-work" ? work : personal));
  const deps: HubDeps = { sources: async () => sources, google, icsText: async () => ICS, defaultZone: "Asia/Kolkata" };
  return { hub: createCalendarHub(deps), sources, personal, work, google };
}

const day = { start: new Date("2026-12-10T18:30:00Z"), end: new Date("2026-12-11T18:30:00Z") };

describe("calendar hub", () => {
  it("merges every calendar in time order, labelled and coloured, showing a meeting on two calendars once", async () => {
    const { hub } = setup();
    const { events, problems } = await hub.events(day, "Asia/Kolkata");
    expect(problems).toEqual([]);
    expect(events.map((e) => [e.start.slice(11), e.title, e.calendar])).toEqual([
      ["07:00", "Gym", "Personal"],
      ["10:00", "Standup", "Work"],
      ["14:30", "Board sync", "Board"],
      ["16:00", "Design review", "Personal"],
    ]);
    expect(events.find((e) => e.calendar === "Board")).toMatchObject({ readOnly: true, color: "#3ccf91", id: "i1~ics-1" });
  });

  it("asks each account for its own calendar only (token isolation)", async () => {
    const { hub, personal, work, google } = setup();
    await hub.events(day, "Asia/Kolkata");
    expect(google.mock.calls.map((c) => c[0]).sort()).toEqual(["acc-personal", "acc-work"]);
    expect((personal.listEvents.mock.calls[0] as unknown[])[2]).toBe("me@gmail.com");
    expect((work.listEvents.mock.calls[0] as unknown[])[2]).toBe("me@york.ie");
  });

  it("filters to one calendar by its name or its account's name", async () => {
    const { hub } = setup();
    const { events, matched } = await hub.events(day, "Asia/Kolkata", "work");
    expect(matched).toBe(1);
    expect(events.map((e) => e.title)).toEqual(["Standup", "Design review"]);
  });

  it("keeps showing the other calendars when one account is revoked, and says which one failed", async () => {
    const { hub } = setup({ workRevoked: true });
    const { events, problems } = await hub.events(day, "Asia/Kolkata");
    expect(events.map((e) => e.calendar)).not.toContain("Work");
    expect(events.length).toBe(3);
    expect(problems).toEqual([{ sourceId: "w1", label: "Work", reason: "reconnect_needed" }]);
  });

  it("writes to the named calendar's own account, or the default when none is named", async () => {
    const { hub, personal, work } = setup();
    const target = await hub.writable("work");
    if ("error" in target) throw new Error(target.hint);
    const created = await hub.createEvent(target.source, { title: "1:1", start: "2026-12-11T12:00", end: "2026-12-11T12:30", timeZone: "Asia/Kolkata" });
    expect(work.createEvent).toHaveBeenCalledWith(expect.objectContaining({ calendarId: "me@york.ie", title: "1:1" }));
    expect(personal.createEvent).not.toHaveBeenCalled();
    expect(created).toMatchObject({ id: "w1~neww", calendar: "Work" });

    const fallback = await hub.writable();
    expect("source" in fallback && fallback.source.id).toBe("p1");
  });

  it("never writes to read-only or unknown calendars", async () => {
    const { hub } = setup();
    expect(await hub.writable("board")).toMatchObject({ error: "calendar_read_only" });
    expect(await hub.writable("holiday")).toMatchObject({ error: "calendar_not_found" });
    await expect(hub.moveEvent("i1~ics-1", { start: "2026-12-11T10:00", end: "2026-12-11T10:30", timeZone: "Asia/Kolkata" })).rejects.toMatchObject({ reason: "calendar_read_only" });
  });

  it("moves an event on the calendar it came from", async () => {
    const { hub, work, personal } = setup();
    const moved = await hub.moveEvent("w1~we1", { start: "2026-12-11T11:00", end: "2026-12-11T11:30", timeZone: "Asia/Kolkata" });
    expect(work.moveEvent).toHaveBeenCalledWith(expect.objectContaining({ id: "we1", calendarId: "me@york.ie" }));
    expect(personal.moveEvent).not.toHaveBeenCalled();
    expect(moved.id).toBe("w1~we1");
  });

  it("uses the default calendar's time zone", async () => {
    expect(await setup().hub.timeZone()).toBe("Asia/Kolkata");
  });

  it("parses composite ids and matches names", () => {
    expect(splitEventId("w1~abc~def")).toEqual({ sourceId: "w1", eventId: "abc~def" });
    expect(splitEventId("plain")).toBeNull();
    expect(sourceMatches(src({ id: "x", label: "Team rota", accountLabel: "Work" }), "WORK")).toBe(true);
  });
});

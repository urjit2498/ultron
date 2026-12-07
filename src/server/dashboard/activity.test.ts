import { describe, expect, it } from "vitest";
import { describeWeather } from "@/lib/weather";
import { relativeTime, toActivity, toFeed, type AuditRow } from "./activity";

const row = (r: Partial<AuditRow>): AuditRow => ({ id: 1, at: new Date("2026-12-07T10:00:00Z"), actor: "assistant", action: "tool.call", tool: null, summary: null, outcome: "success", ...r });

describe("activity feed", () => {
  it("speaks plainly about what happened", () => {
    expect(toActivity(row({ tool: "get_travel_info", summary: "Check the route to Kalupur Railway Station" }))?.text).toBe("Check the route to Kalupur Railway Station");
    expect(toActivity(row({ tool: "calendar_list_events" }))?.text).toBe("Read your calendar");
    expect(toActivity(row({ action: "memory.save", summary: "preference: Prefers chai" }))?.text).toBe("Remembered: Prefers chai");
    expect(toActivity(row({ action: "memory.suggest", summary: "1 suggested", outcome: "pending" }))?.text).toBe("Suggested 1 memory to review");
    expect(toActivity(row({ action: "memory.suggest", summary: "3 suggested", outcome: "pending" }))?.text).toBe("Suggested 3 memories to review");
    expect(toActivity(row({ action: "approval.request", summary: 'Add "Lunch"', outcome: "pending" }))).toMatchObject({ text: 'Asked your OK: Add "Lunch"', tone: "waiting" });
  });

  it("flags problems", () => {
    expect(toActivity(row({ tool: "web_search", outcome: "failure" }))).toMatchObject({ text: "Searched the web — it didn't work", tone: "problem" });
    expect(toActivity(row({ action: "auth.sign_in", outcome: "denied" }))).toMatchObject({ tone: "problem" });
    expect(toActivity(row({ action: "connection.revoked", tool: "google_calendar", outcome: "failure" }))).toMatchObject({ href: "/meetings", tone: "problem" });
  });

  it("drops routine noise but keeps failed model calls", () => {
    expect(toActivity(row({ action: "chat.turn" }))).toBeNull();
    expect(toActivity(row({ action: "voice.transcribe" }))).toBeNull();
    expect(toActivity(row({ action: "chat.turn", outcome: "failure" }))?.tone).toBe("problem");
  });

  it("limits the feed and labels times", () => {
    const rows = Array.from({ length: 20 }, (_, i) => row({ id: i, tool: "get_current_datetime", at: new Date(Date.UTC(2026, 11, 7, 9, 55 - i)) }));
    const feed = toFeed(rows, 5, Date.UTC(2026, 11, 7, 10, 0));
    expect(feed).toHaveLength(5);
    expect(feed[0]!.when).toBe("5 minutes ago");
  });

  it("formats relative times", () => {
    const now = Date.UTC(2026, 11, 7, 12, 0);
    expect(relativeTime(new Date(now - 30_000), now)).toBe("just now");
    expect(relativeTime(new Date(now - 3 * 3600_000), now)).toBe("3 hours ago");
    expect(relativeTime(new Date(now - 26 * 3600_000), now)).toBe("yesterday");
  });
});

describe("weather codes", () => {
  it("maps Open-Meteo WMO codes to words", () => {
    expect(describeWeather(0)).toBe("Clear");
    expect(describeWeather(2)).toBe("Partly cloudy");
    expect(describeWeather(63)).toBe("Rain");
    expect(describeWeather(95)).toBe("Thunderstorm");
    expect(describeWeather(-1)).toBe("Weather");
  });
});

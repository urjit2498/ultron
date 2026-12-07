import { describe, expect, it } from "vitest";
import { addDays, addMinutes, dayRange, formatLocal, instantToLocal, isLocalDateTime, offsetMinutes, resolveDay, zonedToInstant } from "./time";

describe("time zones", () => {
  it("knows Asia/Kolkata is UTC+5:30 with no DST", () => {
    expect(offsetMinutes(new Date("2026-06-01T00:00:00Z"), "Asia/Kolkata")).toBe(330);
    expect(offsetMinutes(new Date("2026-12-01T00:00:00Z"), "Asia/Kolkata")).toBe(330);
  });

  it("converts local wall-clock time to an instant and back", () => {
    expect(zonedToInstant("2026-12-11T13:00", "Asia/Kolkata").toISOString()).toBe("2026-12-11T07:30:00.000Z");
    expect(instantToLocal(new Date("2026-12-11T07:30:00Z"), "Asia/Kolkata")).toBe("2026-12-11T13:00");
  });

  it("handles DST zones", () => {
    // London is UTC+0 in winter and UTC+1 in summer.
    expect(zonedToInstant("2026-01-15T09:00", "Europe/London").toISOString()).toBe("2026-01-15T09:00:00.000Z");
    expect(zonedToInstant("2026-07-15T09:00", "Europe/London").toISOString()).toBe("2026-07-15T08:00:00.000Z");
  });

  it("resolves today/tomorrow in the owner's zone, not UTC", () => {
    // 20:00 UTC on the 7th is already 01:30 on the 8th in Kolkata.
    const now = new Date("2026-12-07T20:00:00Z");
    expect(resolveDay("today", "Asia/Kolkata", now)).toBe("2026-12-08");
    expect(resolveDay("tomorrow", "Asia/Kolkata", now)).toBe("2026-12-09");
    expect(resolveDay("2026-12-25", "Asia/Kolkata", now)).toBe("2026-12-25");
    expect(resolveDay("next friday", "Asia/Kolkata", now)).toBeNull();
  });

  it("builds day ranges and adds time", () => {
    const { start, end } = dayRange("2026-12-11", "Asia/Kolkata");
    expect(start.toISOString()).toBe("2026-12-10T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-12-11T18:30:00.000Z");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMinutes("2026-12-11T23:30", 45)).toBe("2026-12-12T00:15");
  });

  it("validates and formats local datetimes", () => {
    expect(isLocalDateTime("2026-12-11T13:00")).toBe(true);
    expect(isLocalDateTime("2026-12-11 13:00")).toBe(false);
    expect(isLocalDateTime("2026-13-11T13:00")).toBe(false);
    expect(formatLocal("2026-12-11T13:00")).toBe("Fri 11 Dec, 13:00");
  });
});

// Time-zone arithmetic without a date library. "Local" means wall-clock time in a given IANA zone.

export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

export const isLocalDate = (s: string) => LOCAL_DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const isLocalDateTime = (s: string) => LOCAL_DATETIME.test(s) && !Number.isNaN(Date.parse(`${s.length === 16 ? `${s}:00` : s}Z`));

/** Minutes the zone is ahead of UTC at `instant` (e.g. +330 for Asia/Kolkata). */
export function offsetMinutes(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(instant)
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const asUtc = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return Math.round((asUtc - instant.getTime()) / 60000);
}

/** The instant at which the zone's wall clock shows `local` ("YYYY-MM-DDTHH:mm[:ss]"). */
export function zonedToInstant(local: string, timeZone: string): Date {
  const naive = Date.parse(`${local.length === 16 ? `${local}:00` : local}Z`);
  // Two passes handle offset changes (DST) between the naive guess and the answer.
  let instant = naive - offsetMinutes(new Date(naive), timeZone) * 60000;
  instant = naive - offsetMinutes(new Date(instant), timeZone) * 60000;
  return new Date(instant);
}

/** Wall-clock date ("YYYY-MM-DD") in the zone at `instant`. */
export function localDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/** Adds whole days to a local date string. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Adds minutes to a local datetime string, staying in wall-clock terms. */
export function addMinutes(local: string, minutes: number): string {
  const d = new Date(`${local.length === 16 ? `${local}:00` : local}Z`);
  d.setUTCMinutes(d.getUTCMinutes() + minutes);
  return d.toISOString().slice(0, 16);
}

/** Resolves "today" / "tomorrow" / "YYYY-MM-DD" to a local date in the zone. */
export function resolveDay(day: string | undefined, timeZone: string, now = new Date()): string | null {
  const today = localDate(now, timeZone);
  if (!day || day === "today") return today;
  if (day === "tomorrow") return addDays(today, 1);
  if (day === "yesterday") return addDays(today, -1);
  return isLocalDate(day) ? day : null;
}

/** [start, end) instants covering `days` local days starting at `date`. */
export function dayRange(date: string, timeZone: string, days = 1): { start: Date; end: Date } {
  return { start: zonedToInstant(`${date}T00:00`, timeZone), end: zonedToInstant(`${addDays(date, days)}T00:00`, timeZone) };
}

/** "Fri 11 Dec, 13:00" for a local datetime string (no zone conversion). */
export function formatLocal(local: string): string {
  const d = new Date(`${local.length === 16 ? `${local}:00` : local}Z`);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

/** Local wall-clock "YYYY-MM-DDTHH:mm" for an instant in the zone. */
export function instantToLocal(instant: Date, timeZone: string): string {
  const shifted = new Date(instant.getTime() + offsetMinutes(instant, timeZone) * 60000);
  return shifted.toISOString().slice(0, 16);
}

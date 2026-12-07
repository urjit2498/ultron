// Minimal iCalendar (RFC 5545) reader for private calendar links: VEVENTs with time zones, all-day
// events, and the common recurrence rules (DAILY / WEEKLY with BYDAY / MONTHLY, INTERVAL, COUNT, UNTIL,
// EXDATE, and moved single occurrences via RECURRENCE-ID). Pure; no network.

import { addDays, instantToLocal, zonedToInstant } from "./time";

export type IcsEvent = {
  uid: string;
  title: string;
  /** Local wall-clock "YYYY-MM-DDTHH:mm" in the owner's zone, or "YYYY-MM-DD" for all-day events. */
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  /** Untrusted text from the calendar's owner. */
  description: string | null;
};

type Prop = { name: string; params: Record<string, string>; value: string };
type RawEvent = Record<string, Prop[]>;

/** Unfolds continuation lines and splits a property into name, params and value. */
function parseLines(text: string): Prop[] {
  const unfolded = text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const props: Prop[] = [];
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (colon < 1) continue;
    const [name = "", ...paramParts] = line.slice(0, colon).split(";");
    const params: Record<string, string> = {};
    for (const part of paramParts) {
      const eq = part.indexOf("=");
      if (eq > 0) params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).replace(/^"|"$/g, "");
    }
    props.push({ name: name.toUpperCase(), params, value: line.slice(colon + 1) });
  }
  return props;
}

const unescape = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

/** An ICS date or date-time to an instant (timed) or a date (all-day). */
function parseWhen(prop: Prop | undefined, ownerZone: string): { instant: Date; date: string | null } | null {
  if (!prop) return null;
  const v = prop.value.trim();
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (d || prop.params.VALUE === "DATE") {
    const m = d ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    return { instant: zonedToInstant(`${date}T00:00`, ownerZone), date };
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!t) return null;
  const local = `${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}`;
  if (t[7] === "Z") return { instant: new Date(`${local}Z`), date: null };
  const zone = prop.params.TZID && isZone(prop.params.TZID) ? prop.params.TZID : ownerZone;
  return { instant: zonedToInstant(local, zone), date: null };
}

function isZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseDuration(v: string | undefined): number | null {
  const m = v && /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const [, w = "0", d = "0", h = "0", min = "0", s = "0"] = m;
  return (((Number(w) * 7 + Number(d)) * 24 + Number(h)) * 60 + Number(min)) * 60_000 + Number(s) * 1000;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Occurrence start instants of a rule within [from, to), stepping in the event's own zone. */
function expand(first: Date, rule: string, zone: string, from: Date, to: Date, exdates: Set<number>): Date[] {
  const r = Object.fromEntries(rule.split(";").map((kv) => kv.split("=") as [string, string]));
  const freq = r.FREQ;
  const interval = Math.max(1, Number(r.INTERVAL ?? 1));
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  const until = r.UNTIL ? parseWhen({ name: "UNTIL", params: {}, value: r.UNTIL }, zone)?.instant : undefined;
  const firstLocal = instantToLocal(first, zone);
  const time = firstLocal.slice(10);
  const days = r.BYDAY ? r.BYDAY.split(",").map((d) => WEEKDAYS.indexOf(d.slice(-2))).filter((d) => d >= 0) : null;

  const out: Date[] = [];
  let produced = 0;
  const emit = (date: string) => {
    const at = zonedToInstant(`${date}${time}`, zone);
    if (at < first) return true;
    if (until && at > until) return false;
    produced++;
    if (produced > count) return false;
    if (at >= from && at < to && !exdates.has(at.getTime())) out.push(at);
    return at < to;
  };

  let date = firstLocal.slice(0, 10);
  for (let guard = 0; guard < 3000; guard++) {
    if (freq === "DAILY") {
      if (!emit(date)) break;
      date = addDays(date, interval);
    } else if (freq === "WEEKLY") {
      // Walk week by week from the week of the first occurrence.
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      const weekStart = addDays(date, -weekday);
      let keepGoing = true;
      for (const d of (days ?? [new Date(`${firstLocal.slice(0, 10)}T00:00:00Z`).getUTCDay()]).sort((a, b) => a - b)) {
        keepGoing = emit(addDays(weekStart, d));
        if (!keepGoing) break;
      }
      if (!keepGoing) break;
      date = addDays(weekStart, 7 * interval);
    } else if (freq === "MONTHLY") {
      if (!emit(date)) break;
      const [y, m, d] = date.split("-").map(Number) as [number, number, number];
      const next = new Date(Date.UTC(y, m - 1 + interval, 1));
      const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
      date = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
    } else {
      // Unsupported rule (e.g. YEARLY): show the first occurrence only.
      emit(date);
      break;
    }
  }
  return out;
}

/** Events overlapping [from, to), in the owner's zone, sorted by start. */
export function parseIcs(text: string, from: Date, to: Date, ownerZone: string): IcsEvent[] {
  const props = parseLines(text);
  const raws: RawEvent[] = [];
  let current: RawEvent | null = null;
  let depth = 0;
  for (const p of props) {
    if (p.name === "BEGIN" && p.value === "VEVENT") {
      current = {};
      depth = 0;
    } else if (current && p.name === "BEGIN") depth++;
    else if (current && p.name === "END" && p.value !== "VEVENT") depth--;
    else if (current && p.name === "END" && p.value === "VEVENT") {
      raws.push(current);
      current = null;
    } else if (current && depth === 0) (current[p.name] ??= []).push(p);
  }

  // Moved single occurrences replace the generated ones.
  const overrides = new Map<string, number[]>();
  for (const e of raws) {
    const rid = parseWhen(e["RECURRENCE-ID"]?.[0], ownerZone);
    const uid = e.UID?.[0]?.value;
    if (rid && uid) (overrides.get(uid) ?? overrides.set(uid, []).get(uid)!).push(rid.instant.getTime());
  }

  const events: IcsEvent[] = [];
  for (const e of raws) {
    if (e.STATUS?.[0]?.value === "CANCELLED") continue;
    const start = parseWhen(e.DTSTART?.[0], ownerZone);
    if (!start) continue;
    const endProp = parseWhen(e.DTEND?.[0], ownerZone);
    const duration = endProp ? endProp.instant.getTime() - start.instant.getTime() : (parseDuration(e.DURATION?.[0]?.value) ?? (start.date ? 86_400_000 : 0));
    const uid = e.UID?.[0]?.value ?? `${start.instant.getTime()}`;
    const zone = e.DTSTART?.[0]?.params.TZID && isZone(e.DTSTART[0].params.TZID) ? e.DTSTART[0].params.TZID : ownerZone;
    const rule = e.RRULE?.[0]?.value;
    const isOverride = !!e["RECURRENCE-ID"];
    const exdates = new Set<number>(
      (e.EXDATE ?? []).flatMap((p) => p.value.split(",").map((v) => parseWhen({ ...p, value: v }, ownerZone)?.instant.getTime() ?? -1)),
    );
    for (const t of overrides.get(uid) ?? []) if (!isOverride) exdates.add(t);

    const starts = rule && !isOverride ? expand(start.instant, rule, zone, new Date(from.getTime() - duration), to, exdates) : [start.instant];
    for (const at of starts) {
      const endAt = new Date(at.getTime() + duration);
      if (endAt <= from || at >= to) continue;
      const allDay = !!start.date;
      events.push({
        uid,
        title: unescape(e.SUMMARY?.[0]?.value ?? "(no title)").slice(0, 200),
        start: allDay ? instantToLocal(at, ownerZone).slice(0, 10) : instantToLocal(at, ownerZone),
        end: allDay ? addDays(instantToLocal(at, ownerZone).slice(0, 10), Math.max(1, Math.round(duration / 86_400_000))) : instantToLocal(endAt, ownerZone),
        allDay,
        location: e.LOCATION?.[0] ? unescape(e.LOCATION[0].value).slice(0, 200) : null,
        description: e.DESCRIPTION?.[0] ? unescape(e.DESCRIPTION[0].value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) : null,
      });
    }
  }
  return events.sort((a, b) => a.start.localeCompare(b.start));
}

/** Accepts https:// or webcal:// calendar links; returns the https URL or null. */
export function normaliseIcsUrl(input: string): string | null {
  try {
    const url = new URL(input.trim().replace(/^webcals?:\/\//i, "https://"));
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

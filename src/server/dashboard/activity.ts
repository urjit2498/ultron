// Turns raw audit entries into short, friendly activity lines for the dashboard feed.

export type AuditRow = { id: number; at: Date; actor: string; action: string; tool: string | null; summary: string | null; outcome: string };

export type ActivityItem = { id: string; at: Date; text: string; tone: "done" | "waiting" | "problem" | "info"; href?: string; when?: string };

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "5 minutes ago", "yesterday"… relative to `now`. */
export function relativeTime(at: Date, now: number): string {
  const minutes = Math.round((at.getTime() - now) / 60000);
  if (minutes === 0) return "just now";
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  return Math.abs(hours) < 24 ? rtf.format(hours, "hour") : rtf.format(Math.round(hours / 24), "day");
}

/** Routine events that would drown the feed. */
const NOISE = new Set(["voice.transcribe", "voice.speak", "chat.turn"]);

const TOOL_LABEL: Record<string, string> = {
  get_current_datetime: "Checked the time",
  get_current_location: "Checked your location",
  get_travel_info: "Checked a route",
  web_search: "Searched the web",
  recall_memories: "Looked through memory",
  remember: "Saved a memory",
  calendar_list_events: "Read your calendar",
  calendar_find_free_time: "Found free time",
  calendar_create_event: "Added a calendar event",
  calendar_move_event: "Moved a calendar event",
  youtube_search: "Searched YouTube",
  youtube_summarize: "Summarised a video",
  youtube_save: "Saved a video",
  youtube_list_saved: "Listed saved videos",
  create_briefing: "Prepared a briefing",
};

const clip = (s: string | null, n = 70) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : (s ?? ""));

export function toActivity(row: AuditRow): ActivityItem | null {
  if (NOISE.has(row.action)) return row.outcome === "failure" ? { id: String(row.id), at: row.at, text: "A request to the model failed", tone: "problem" } : null;
  const base = { id: String(row.id), at: row.at };
  switch (row.action) {
    case "tool.call": {
      const label = (row.tool && TOOL_LABEL[row.tool]) ?? `Used ${row.tool ?? "a tool"}`;
      if (row.outcome === "failure") return { ...base, text: `${label} — it didn't work`, tone: "problem" };
      if (row.outcome === "denied") return { ...base, text: `${label} — not allowed`, tone: "problem" };
      return { ...base, text: row.summary ? clip(row.summary) : label, tone: "done" };
    }
    case "approval.request":
      return { ...base, text: `Asked your OK: ${clip(row.summary)}`, tone: "waiting" };
    case "approval.approve":
      return { ...base, text: `You approved: ${clip(row.summary)}`, tone: "done" };
    case "approval.reject":
      return { ...base, text: `You declined: ${clip(row.summary)}`, tone: "info" };
    case "approval.expire":
      return { ...base, text: `Approval expired: ${clip(row.summary)}`, tone: "info" };
    case "memory.save":
      return { ...base, text: `Remembered: ${clip(row.summary?.replace(/^\w+: /, "") ?? "")}`, tone: "done", href: "/memory" };
    case "memory.suggest":
      return { ...base, text: `Suggested ${row.summary?.replace(/ suggested$/, "") ?? "new"} ${row.summary?.startsWith("1 ") ? "memory" : "memories"} to review`, tone: "waiting", href: "/memory" };
    case "memory.approve":
      return { ...base, text: `You kept a memory: ${clip(row.summary)}`, tone: "done", href: "/memory" };
    case "memory.delete":
      return { ...base, text: "You deleted a memory", tone: "info", href: "/memory" };
    case "job.daily_brief":
    case "job.end_of_day":
      return { ...base, text: row.outcome === "success" ? `Prepared ${clip(row.summary)}` : "A scheduled report failed", tone: row.outcome === "success" ? "done" : "problem", href: "/reports" };
    case "connection.connect":
      return { ...base, text: `Connected ${row.tool === "google_calendar" ? "Google Calendar" : (row.tool ?? "a service")}`, tone: "done" };
    case "connection.revoked":
      return { ...base, text: "Google Calendar needs reconnecting", tone: "problem", href: "/meetings" };
    case "auth.sign_in":
      return row.outcome === "denied" ? { ...base, text: "Blocked a sign-in from another Google account", tone: "problem" } : { ...base, text: "You signed in", tone: "info" };
    case "settings.voice":
      return { ...base, text: "Changed ULTRON's voice", tone: "info" };
    case "profile.update":
      return { ...base, text: "Updated your profile", tone: "info", href: "/memory" };
    default:
      return null;
  }
}

export function toFeed(rows: AuditRow[], limit: number, now = Date.now()): ActivityItem[] {
  const out: ActivityItem[] = [];
  for (const row of rows) {
    const item = toActivity(row);
    if (item) out.push({ ...item, when: relativeTime(item.at, now) });
    if (out.length >= limit) break;
  }
  return out;
}

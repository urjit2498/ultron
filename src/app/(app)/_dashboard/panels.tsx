import type { Dashboard } from "@/server/dashboard/load";
import { SkillButton } from "@/components/dashboard/client-panels";
import { Panel, PanelEmpty } from "@/components/dashboard/Panel";

const time = (local: string) => local.slice(11, 16);

export function TodayPanel({ agenda, id }: { agenda: Dashboard["agenda"]; id: string }) {
  return (
    <Panel id={id} title="Today" action={agenda?.status === "connected" ? { href: "/meetings", label: "Week" } : undefined}>
      {agenda?.status === "connected" ? (
        agenda.events.length === 0 ? (
          <PanelEmpty text="Nothing scheduled today. A clear run." />
        ) : (
          <ol className="relative space-y-3 border-l border-border pl-4">
            {agenda.events.slice(0, 5).map((e) => {
              const next = agenda.next?.id === e.id;
              return (
                <li key={e.id} className="relative">
                  <span
                    className={`absolute -left-[21px] top-1.5 size-2.5 rounded-full ${next ? "shadow-[0_0_10px_var(--color-accent)] ring-2 ring-accent" : ""}`}
                    style={{ background: e.color }}
                    aria-hidden="true"
                  />
                  <p className="font-mono text-xs text-muted">
                    {e.allDay ? "All day" : `${time(e.start)}–${time(e.end)}`} <span className="font-sans">· {e.calendar}</span>
                  </p>
                  <p className={`truncate text-sm ${next ? "text-text" : "text-text/80"}`}>
                    {e.title}
                    {next && <span className="ml-2 text-[10px] uppercase tracking-widest text-accent-bright">Next</span>}
                  </p>
                </li>
              );
            })}
          </ol>
        )
      ) : agenda?.status === "reconnect_needed" ? (
        <PanelEmpty text="Calendar access expired." action={{ href: "/meetings", label: "Reconnect" }} />
      ) : agenda?.status === "not_connected" || agenda?.status === "not_configured" ? (
        <PanelEmpty text="Connect your calendars (work and personal) and your day appears here: meetings, free time and what's next." action={{ href: "/meetings", label: "Connect calendar" }} />
      ) : (
        <PanelEmpty text="Couldn't reach your calendar just now." action={{ href: "/meetings", label: "Open Meetings" }} />
      )}
    </Panel>
  );
}

const TONE: Record<string, string> = { done: "bg-ok", waiting: "bg-warn", problem: "bg-accent", info: "bg-muted" };

export function FeedPanel({ feed, waiting, id }: { feed: Dashboard["feed"]; waiting: Dashboard["waiting"]; id: string }) {
  const needsYou = [
    ...(waiting?.approvals ?? []).map((a) => ({ key: a.id, text: `Waiting for your OK: ${a.description}`, href: "/" })),
    ...(waiting?.suggestions ? [{ key: "suggestions", text: `${waiting.suggestions} suggested ${waiting.suggestions === 1 ? "memory" : "memories"} to review`, href: "/memory" }] : []),
  ];
  return (
    <Panel id={id} title="Live feed" action={{ href: "/activity", label: "All activity" }}>
      {needsYou.length > 0 && (
        <ul className="mb-3 space-y-2">
          {needsYou.slice(0, 2).map((n) => (
            <li key={n.key}>
              <a href={n.href} className="block rounded-xl border border-warn/40 bg-warn/5 px-3 py-2 text-sm hover:bg-warn/10">
                {n.text}
              </a>
            </li>
          ))}
        </ul>
      )}
      {!feed ? (
        <PanelEmpty text="Activity is unavailable while the database is unreachable." />
      ) : feed.length === 0 ? (
        <PanelEmpty text="Nothing yet. Ask ULTRON something and it shows up here." />
      ) : (
        <ul className="space-y-2.5">
          {feed.slice(0, 5 - Math.min(needsYou.length, 2)).map((item) => (
            <li key={item.id} className="flex gap-2.5">
              <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${TONE[item.tone]}`} aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate text-sm text-text/90">{item.text}</p>
                <p className="text-[11px] text-muted">{item.when}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function MemoryPanel({ memory, id }: { memory: Dashboard["memory"]; id: string }) {
  return (
    <Panel id={id} title="Memory" action={{ href: "/memory", label: "Open" }}>
      {!memory ? (
        <PanelEmpty text="Memory is unavailable while the database is unreachable." />
      ) : memory.total === 0 ? (
        <PanelEmpty text={"Say “ULTRON, remember that…” and it starts learning what matters to you."} />
      ) : (
        <div className="space-y-3">
          <div className="flex items-baseline gap-2">
            <p className="font-mono text-3xl tabular-nums">{memory.total}</p>
            <p className="text-xs text-muted">things ULTRON knows about you</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {memory.byCategory.slice(0, 5).map((c) => (
              <span key={c.category} className="rounded-full border border-border px-2.5 py-0.5 text-[11px] text-muted">
                {c.category} · {c.count}
              </span>
            ))}
          </div>
          <ul className="space-y-1.5">
            {memory.recent.map((m) => (
              <li key={m.id} className="truncate text-sm text-text/80">
                {m.content}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

const DOT: Record<string, string> = { working: "bg-ok", configured: "bg-text/60", "not-configured": "bg-border", "not-connected": "bg-border", error: "bg-accent" };
const STATE_LABEL: Record<string, string> = { working: "Working", configured: "Ready", "not-configured": "Off", "not-connected": "Not connected", error: "Needs attention" };

export function StatusPanel({ statuses, usage, id }: { statuses: Dashboard["statuses"]; usage: Dashboard["usage"]; id: string }) {
  const rows = [...(statuses ?? []), { id: "telegram", name: "Telegram", state: "not-configured", detail: "Coming soon" }];
  return (
    <Panel id={id} title="Systems" action={{ href: "/settings", label: "Settings" }}>
      <ul className="space-y-2">
        {rows.slice(0, 6).map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <span className={`size-2 shrink-0 rounded-full ${DOT[s.state] ?? "bg-border"}`} aria-hidden="true" />
              <span className="truncate">{s.name}</span>
            </span>
            <span className="shrink-0 text-xs text-muted">{STATE_LABEL[s.state] ?? s.state}</span>
          </li>
        ))}
      </ul>
      {usage && (
        <div className="mt-4 space-y-2 border-t border-border pt-3">
          <p className="text-[11px] uppercase tracking-[0.22em] text-muted">Today&apos;s usage</p>
          {usage.map((u) => {
            const pct = Math.round((u.used / u.limit) * 100);
            return (
              <div key={u.metric}>
                <div className="flex justify-between text-xs text-muted">
                  <span>{u.label}</span>
                  <span className="tabular-nums">{pct}%</span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={`${u.label} used today`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                  <div className={`h-full rounded-full ${pct >= 90 ? "bg-accent" : "bg-text/50"}`} style={{ width: `${Math.max(pct, 2)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

export function SkillsPanel({ skills, id }: { skills: Dashboard["skills"]; id: string }) {
  return (
    <Panel id={id} title="Skills" action={{ href: "/skills", label: "Manage" }}>
      {!skills ? (
        <PanelEmpty text="Skills are unavailable while the database is unreachable." />
      ) : skills.length === 0 ? (
        <PanelEmpty text="Create a routine ULTRON runs on a phrase, like “prepare for my next meeting”." action={{ href: "/skills", label: "New skill" }} />
      ) : (
        <ul className="space-y-2">
          {skills.slice(0, 5).map((s) => (
            <li key={s.id}>
              <SkillButton name={s.name} trigger={s.trigger} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

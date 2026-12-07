import { CalendarManager } from "@/components/calendars/CalendarManager";
import { EmptyState, PageHeader } from "@/components/ui/EmptyState";
import { formatLocal } from "@/lib/time";
import { listAccounts, listSources } from "@/server/calendars";
import { loadAgenda } from "@/server/integrations/google-calendar/agenda";

export const metadata = { title: "Meetings · ULTRON" };

const BANNERS: Record<string, string> = {
  ok: "Google account reconnected.",
  added: "Google account connected. Its calendars are listed below.",
  denied: "That account wasn't connected: access was declined.",
  blocked: "That account's organisation blocks ULTRON. Use one of the two options below instead.",
  failed: "Connecting Google failed. Check the setup notes in Settings and try again.",
  invalid_state: "That connection link expired. Try again.",
};

const PROBLEMS: Record<string, string> = {
  reconnect_needed: "access expired, reconnect it below",
  link_expired: "its link no longer works, add it again with a fresh link",
  not_a_calendar: "its link doesn't return a calendar",
  too_large: "it's too large to read",
  blocked_address: "its link isn't allowed",
};

const connectHref = "/api/connect/google/start?service=calendar&return=/meetings";

function WorkAccountHelp({ open }: { open: boolean }) {
  return (
    <details open={open} className="rounded-2xl border border-border bg-surface p-4 text-sm md:p-5">
      <summary className="cursor-pointer font-medium">Work account blocked by your company?</summary>
      <div className="mt-3 space-y-3 text-muted">
        <p>Company Google accounts often can&apos;t connect apps their admin hasn&apos;t approved. Two ways round it, no admin needed:</p>
        <div>
          <p className="font-medium text-text">1. Share your work calendar with your personal Gmail (recommended)</p>
          <p>
            In Google Calendar, signed in to your work account: Settings → your calendar → <b className="text-text">Share with specific people</b> → add your personal Gmail → choose{" "}
            <b className="text-text">Make changes to events</b> (or See all event details for read-only). Then tap <b className="text-text">Refresh list</b> on your Personal account
            here. ULTRON reads it and can add events to it with your OK.
          </p>
        </div>
        <div>
          <p className="font-medium text-text">2. Add it by its secret link (read-only)</p>
          <p>
            Work calendar Settings → <b className="text-text">Secret address in iCal format</b> → copy, then <b className="text-text">Add calendar by link</b> here. ULTRON can read it
            but not add events. Some companies switch this off too.
          </p>
        </div>
      </div>
    </details>
  );
}

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ connect?: string }> }) {
  const { connect } = await searchParams;
  const agenda = await loadAgenda(7);
  const [accounts, sources] = await Promise.all([listAccounts().catch(() => []), listSources().catch(() => [])]);
  const hasAny = accounts.length > 0 || sources.length > 0;

  return (
    <>
      <PageHeader title="Meetings" subtitle="All your calendars for the next seven days" />
      <div className="mx-auto w-full max-w-3xl space-y-6 px-5 pb-16 md:px-10">
        {connect && BANNERS[connect] && (
          <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${connect === "ok" || connect === "added" ? "border-ok/40 bg-ok/10" : "border-accent/40 bg-accent-soft"}`}>
            {BANNERS[connect]}
          </p>
        )}

        {!hasAny && agenda.status !== "not_configured" && (
          <>
            <EmptyState
              title="Connect your calendars"
              body="Connect your Google accounts (work and personal) so ULTRON can brief you, warn about clashes and find free time across all of them. It reads first and asks before it adds or moves anything."
              milestone="Read-only to start"
            />
            <div className="flex justify-center">
              <a href={connectHref} className="inline-block rounded-full bg-accent px-4 py-2 text-sm font-medium text-white">
                Connect a Google account
              </a>
            </div>
          </>
        )}

        {agenda.status === "not_configured" && (
          <EmptyState title="Calendar isn't set up on the server" body="GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY must be set." milestone="Server configuration" />
        )}

        {agenda.status === "error" && (
          <p role="alert" className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
            {agenda.hint}
          </p>
        )}

        {agenda.status === "reconnect_needed" && (
          <p role="alert" className="rounded-lg border border-warn/40 bg-surface px-3 py-2 text-sm">
            Calendar access expired. Reconnect your account below.
          </p>
        )}

        {agenda.status === "connected" && (
          <section aria-label="Schedule" className="space-y-3">
            <p className="text-xs text-muted">
              Times in {agenda.timeZone} · {agenda.canWrite ? "ULTRON can add and move events (with your OK)" : "read-only"}
            </p>
            {agenda.problems.map((p) => (
              <p key={p.sourceId} role="status" className="rounded-lg border border-warn/40 px-3 py-2 text-xs">
                Couldn&apos;t read {p.label}: {PROBLEMS[p.reason] ?? "it didn't respond, trying again shortly"}.
              </p>
            ))}
            {agenda.events.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted">Nothing on your calendars this week.</p>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                {agenda.events.map((e) => (
                  <li key={e.id} className="flex items-start gap-3 p-4">
                    <span aria-hidden className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: e.color }} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{e.title}</p>
                      <p className="text-xs text-muted">
                        {e.allDay ? `${e.start} · all day` : `${formatLocal(e.start)}–${e.end.slice(11)}`}
                        {e.location ? ` · ${e.location}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right text-xs text-muted">
                      <p>{e.calendar}</p>
                      {e.attendees > 0 && <p>{e.attendees} people</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {hasAny && (
          <CalendarManager
            accounts={accounts}
            sources={sources.map(({ id, kind, accountId, label, color, enabled, canWrite, isDefault }) => ({ id, kind, accountId, label, color, enabled, canWrite, isDefault }))}
          />
        )}

        <WorkAccountHelp open={connect === "blocked"} />
      </div>
    </>
  );
}

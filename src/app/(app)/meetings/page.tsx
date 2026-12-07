import { revalidatePath } from "next/cache";
import { EmptyState, PageHeader } from "@/components/ui/EmptyState";
import { formatLocal } from "@/lib/time";
import { disconnect } from "@/server/integrations/google/connection";
import { loadAgenda } from "@/server/integrations/google-calendar/agenda";

export const metadata = { title: "Meetings · ULTRON" };

const BANNERS: Record<string, string> = {
  ok: "Google Calendar connected.",
  denied: "Google Calendar wasn't connected: access was declined.",
  failed: "Connecting Google Calendar failed. Check the setup notes in Settings and try again.",
  invalid_state: "That connection link expired. Try again.",
};

const connectHref = (write = false) => `/api/connect/google/start?service=calendar${write ? "&write=1" : ""}&return=/meetings`;

function Button({ href, children, primary = false }: { href: string; children: React.ReactNode; primary?: boolean }) {
  return (
    <a href={href} className={`inline-block rounded-full px-4 py-2 text-sm ${primary ? "bg-accent font-medium text-white" : "border border-border text-muted hover:text-text"}`}>
      {children}
    </a>
  );
}

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ connect?: string }> }) {
  const { connect } = await searchParams;
  const agenda = await loadAgenda(7);

  async function disconnectAction() {
    "use server";
    await disconnect("google_calendar");
    revalidatePath("/meetings");
  }

  return (
    <>
      <PageHeader title="Meetings" subtitle="Your schedule for the next seven days" />
      <div className="mx-auto w-full max-w-3xl space-y-6 px-5 pb-16 md:px-10">
        {connect && BANNERS[connect] && (
          <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${connect === "ok" ? "border-ok/40 bg-ok/10" : "border-accent/40 bg-accent-soft"}`}>
            {BANNERS[connect]}
          </p>
        )}

        {agenda.status === "not_connected" && (
          <EmptyState
            title="Connect Google Calendar"
            body="ULTRON will read your schedule so it can brief you and find free time. It asks separately, and only when needed, before it can add or move events."
            milestone="Read-only to start"
          />
        )}
        {agenda.status === "not_connected" && (
          <div className="flex justify-center">
            <Button href={connectHref()} primary>
              Connect Google Calendar
            </Button>
          </div>
        )}

        {agenda.status === "reconnect_needed" && (
          <div className="rounded-2xl border border-warn/40 bg-surface p-5 text-center">
            <p className="text-sm">Google Calendar access expired or was revoked.</p>
            <div className="mt-3">
              <Button href={connectHref()} primary>
                Reconnect
              </Button>
            </div>
          </div>
        )}

        {agenda.status === "not_configured" && (
          <EmptyState title="Calendar isn't set up on the server" body="GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY must be set." milestone="Server configuration" />
        )}

        {agenda.status === "error" && (
          <p role="alert" className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
            {agenda.hint}
          </p>
        )}

        {agenda.status === "connected" && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted">
                Connected · times in {agenda.timeZone} · {agenda.canWrite ? "ULTRON can add and move events (with your OK)" : "read-only"}
              </p>
              <div className="flex gap-2">
                {!agenda.canWrite && <Button href={connectHref(true)}>Allow changes</Button>}
                <form action={disconnectAction}>
                  <button type="submit" className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
                    Disconnect
                  </button>
                </form>
              </div>
            </div>
            {agenda.events.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted">Nothing on your calendar this week.</p>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                {agenda.events.map((e) => (
                  <li key={e.id} className="flex items-start justify-between gap-4 p-4">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{e.title}</p>
                      <p className="text-xs text-muted">
                        {e.allDay ? `${e.start} · all day` : `${formatLocal(e.start)}–${e.end.slice(11)}`}
                        {e.location ? ` · ${e.location}` : ""}
                      </p>
                    </div>
                    {e.attendees > 0 && <span className="shrink-0 text-xs text-muted">{e.attendees} people</span>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </>
  );
}

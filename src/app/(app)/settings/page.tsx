import { VoicePicker } from "@/components/settings/VoicePicker";
import { PageHeader } from "@/components/ui/EmptyState";
import { getVoice } from "@/server/voice";
import { getOwner, signOut } from "@/server/auth/auth";
import { getConnectionStatuses, type ConnectionState } from "@/server/status/connections";
import { getSpendGuard } from "@/server/usage";

export const metadata = { title: "Settings · ULTRON" };

const BADGE: Record<ConnectionState, { label: string; className: string }> = {
  working: { label: "Working", className: "bg-ok/15 text-ok" },
  configured: { label: "Key set", className: "bg-surface-2 text-text" },
  "not-configured": { label: "Not configured", className: "bg-surface-2 text-muted" },
  "not-connected": { label: "Not connected", className: "bg-surface-2 text-muted" },
  error: { label: "Error", className: "bg-accent-soft text-accent-bright" },
};

export default async function SettingsPage() {
  const [owner, statuses, usage] = await Promise.all([getOwner(), getConnectionStatuses(), getSpendGuard().usage().catch(() => null)]);
  let voiceMissing: string[] = [];
  try {
    const voice = getVoice();
    if ("missing" in voice) voiceMissing = voice.missing;
  } catch {
    voiceMissing = ["a valid environment"];
  }

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: "/signin" });
  }

  return (
    <>
      <PageHeader title="Settings" />
      <div className="mx-auto w-full max-w-3xl space-y-8 px-5 pb-10 md:px-10">
        <section aria-labelledby="account">
          <h2 id="account" className="mb-3 text-xs uppercase tracking-widest text-muted">
            Account
          </h2>
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{owner?.name ?? "Owner"}</p>
              <p className="truncate text-sm text-muted">{owner?.email}</p>
            </div>
            <form action={signOutAction}>
              <button type="submit" className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
                Sign out
              </button>
            </form>
          </div>
        </section>

        <section aria-labelledby="voice">
          <h2 id="voice" className="mb-3 text-xs uppercase tracking-widest text-muted">
            Voice
          </h2>
          <div className="rounded-2xl border border-border bg-surface p-4">
            {voiceMissing.length === 0 ? <VoicePicker /> : <p className="text-sm text-muted">Voice is off until these are set: {voiceMissing.join(", ")}.</p>}
          </div>
        </section>

        <section aria-labelledby="usage">
          <h2 id="usage" className="mb-1 text-xs uppercase tracking-widest text-muted">
            Today&apos;s usage
          </h2>
          <p className="mb-3 text-xs text-muted">Daily caps protect your API bills. They reset at midnight (India time) and are set with ULTRON_DAILY_* on the server.</p>
          {usage ? (
            <ul className="space-y-3 rounded-2xl border border-border bg-surface p-4">
              {usage.map((u) => {
                const pct = Math.round((u.used / u.limit) * 100);
                return (
                  <li key={u.metric}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span>{u.label}</span>
                      <span className="text-muted">
                        {u.used.toLocaleString("en-IN")} / {u.limit.toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={u.label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                      <div className={`h-full rounded-full ${pct >= 90 ? "bg-accent" : "bg-text/60"}`} style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">Usage is unavailable while the database is unreachable.</p>
          )}
        </section>

        <section aria-labelledby="connections">
          <h2 id="connections" className="mb-1 text-xs uppercase tracking-widest text-muted">
            Connections
          </h2>
          <p className="mb-3 text-xs text-muted">&ldquo;Key set&rdquo; means configured but not yet checked live. &ldquo;Working&rdquo; means a live check just succeeded.</p>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {statuses.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{s.name}</p>
                  <p className="truncate text-xs text-muted">{s.detail}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${BADGE[s.state].className}`}>{BADGE[s.state].label}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

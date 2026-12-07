import { PageHeader } from "@/components/ui/EmptyState";
import { getOwner, signOut } from "@/server/auth/auth";
import { getConnectionStatuses, type ConnectionState } from "@/server/status/connections";

export const metadata = { title: "Settings · ULTRON" };

const BADGE: Record<ConnectionState, { label: string; className: string }> = {
  working: { label: "Working", className: "bg-ok/15 text-ok" },
  configured: { label: "Key set", className: "bg-surface-2 text-text" },
  "not-configured": { label: "Not configured", className: "bg-surface-2 text-muted" },
  "not-connected": { label: "Not connected", className: "bg-surface-2 text-muted" },
  error: { label: "Error", className: "bg-accent-soft text-accent" },
};

export default async function SettingsPage() {
  const [owner, statuses] = await Promise.all([getOwner(), getConnectionStatuses()]);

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

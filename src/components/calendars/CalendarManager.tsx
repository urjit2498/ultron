"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

export type AccountItem = { id: string; email: string; label: string; status: string; canWrite: boolean };
export type SourceItem = {
  id: string;
  kind: "google" | "ics";
  accountId: string | null;
  label: string;
  color: string;
  enabled: boolean;
  canWrite: boolean;
  isDefault: boolean;
};

async function api(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Something went wrong.");
  }
  return response.status === 204 ? null : response.json();
}

const connectHref = (write = false) => `/api/connect/google/start?service=calendar${write ? "&write=1" : ""}&return=/meetings`;
const pill = "rounded-full border border-border px-3 py-1.5 text-xs text-muted hover:text-text disabled:opacity-50";

function Row({ source, busy, onChange, onRemove }: { source: SourceItem; busy: boolean; onChange: (patch: Partial<SourceItem>) => void; onRemove?: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <input
        type="checkbox"
        checked={source.enabled}
        disabled={busy}
        onChange={(e) => onChange({ enabled: e.target.checked })}
        aria-label={`Show ${source.label}`}
        className="size-4 accent-[var(--color-accent)]"
      />
      <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: source.color }} />
      <span className="min-w-0 flex-1 truncate text-sm">{source.label}</span>
      {!source.canWrite && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">read-only</span>}
      {source.isDefault ? (
        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] text-accent-bright">default for new events</span>
      ) : (
        source.canWrite && (
          <button type="button" disabled={busy} onClick={() => onChange({ isDefault: true })} className={pill}>
            Make default
          </button>
        )
      )}
      {onRemove && (
        <button type="button" disabled={busy} onClick={onRemove} className={pill}>
          Remove
        </button>
      )}
    </li>
  );
}

/** Connected Google accounts, their calendars, calendars added by link, and the default for new events. */
export function CalendarManager({ accounts, sources }: { accounts: AccountItem[]; sources: SourceItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState({ label: "", url: "" });

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const patchSource = (id: string, patch: Partial<SourceItem>) => run(() => api(`/api/calendars/${id}`, { method: "PATCH", body: JSON.stringify(patch) }));

  function rename(account: AccountItem) {
    const label = window.prompt("Name this account (for example Work or Personal)", account.label)?.trim();
    if (label && label !== account.label) void run(() => api(`/api/calendars/accounts/${account.id}`, { method: "PATCH", body: JSON.stringify({ label }) }));
  }

  function disconnect(account: AccountItem) {
    if (window.confirm(`Disconnect ${account.label} (${account.email})? ULTRON stops reading its calendars. Your other accounts stay connected.`))
      void run(() => api(`/api/calendars/accounts/${account.id}`, { method: "DELETE" }));
  }

  async function addLink(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await api("/api/calendars", { method: "POST", body: JSON.stringify(link) });
      setLink({ label: "", url: "" });
      setAdding(false);
    });
  }

  const links = sources.filter((s) => s.kind === "ics");

  return (
    <section aria-labelledby="calendars-heading" className="space-y-4 rounded-2xl border border-border bg-surface p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="calendars-heading" className="text-sm font-medium">
          Your calendars
        </h2>
        <div className="flex flex-wrap gap-2">
          <a href={connectHref()} className={pill}>
            {accounts.length ? "Connect another Google account" : "Connect a Google account"}
          </a>
          <button type="button" onClick={() => setAdding((v) => !v)} className={pill} aria-expanded={adding}>
            Add calendar by link
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          {error}
        </p>
      )}

      {adding && (
        <form onSubmit={addLink} className="space-y-3 rounded-xl border border-border p-3">
          <p className="text-xs text-muted">
            In Google Calendar on the web, open the calendar&apos;s Settings and copy <b className="text-text">Secret address in iCal format</b>. ULTRON stores it encrypted, reads it
            only, and never shows it again. Outlook: Settings → Calendar → Shared calendars → Publish a calendar → ICS link.
          </p>
          <label className="block text-xs text-muted">
            Name
            <input
              required
              maxLength={60}
              value={link.label}
              onChange={(e) => setLink({ ...link, label: e.target.value })}
              placeholder="Work"
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text"
            />
          </label>
          <label className="block text-xs text-muted">
            Secret iCal address
            <input
              required
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={link.url}
              onChange={(e) => setLink({ ...link, url: e.target.value })}
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 font-mono text-xs text-text"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className={pill}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50">
              {busy ? "Checking…" : "Add calendar"}
            </button>
          </div>
        </form>
      )}

      {accounts.map((account) => {
        const own = sources.filter((s) => s.accountId === account.id);
        return (
          <div key={account.id} className="border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">{account.label}</p>
                <p className="truncate text-xs text-muted">
                  {account.email}
                  {account.status !== "connected" ? " · access expired" : account.canWrite ? " · can add events with your OK" : " · read-only"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {account.status !== "connected" ? (
                  <a href={connectHref()} className="rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-white">
                    Reconnect
                  </a>
                ) : (
                  !account.canWrite && (
                    <a href={connectHref(true)} className={pill}>
                      Allow changes
                    </a>
                  )
                )}
                <button type="button" disabled={busy} onClick={() => run(() => api(`/api/calendars/accounts/${account.id}`, { method: "POST" }))} className={pill}>
                  Refresh list
                </button>
                <button type="button" disabled={busy} onClick={() => rename(account)} className={pill}>
                  Rename
                </button>
                <button type="button" disabled={busy} onClick={() => disconnect(account)} className={pill}>
                  Disconnect
                </button>
              </div>
            </div>
            <ul className="mt-1 divide-y divide-border/60">
              {own.map((s) => (
                <Row key={s.id} source={s} busy={busy} onChange={(patch) => patchSource(s.id, patch)} />
              ))}
            </ul>
          </div>
        );
      })}

      {links.length > 0 && (
        <div className="border-t border-border pt-3">
          <p className="text-sm font-medium">Added by link</p>
          <ul className="mt-1 divide-y divide-border/60">
            {links.map((s) => (
              <Row
                key={s.id}
                source={s}
                busy={busy}
                onChange={(patch) => patchSource(s.id, patch)}
                onRemove={() => window.confirm(`Remove "${s.label}"?`) && run(() => api(`/api/calendars/${s.id}`, { method: "DELETE" }))}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

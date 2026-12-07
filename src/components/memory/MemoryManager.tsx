"use client";

import { useState, type FormEvent } from "react";

export type MemoryView = { id: string; content: string; category: string; status: string; source: string; pinned: boolean };
export type ProfileView = { name: string; work: string; goals: string; preferences: string; routines: string };

const CATEGORIES = ["preference", "fact", "project", "instruction", "work", "task", "conversation"];
const PROFILE_FIELDS: { key: keyof ProfileView; label: string; hint: string }[] = [
  { key: "name", label: "Name", hint: "What ULTRON should call you" },
  { key: "work", label: "Work", hint: "Role, company, current projects" },
  { key: "goals", label: "Goals", hint: "What you're working towards" },
  { key: "preferences", label: "Preferences", hint: "Tone, language, units, likes and dislikes" },
  { key: "routines", label: "Routines", hint: "Working hours, time zone, regular commitments" },
];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  if (!response.ok && response.status !== 204) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Something went wrong.");
  }
  return (response.status === 204 ? null : await response.json()) as T;
}

export function MemoryManager({ initialPending, initialActive, initialProfile }: { initialPending: MemoryView[]; initialActive: MemoryView[]; initialProfile: ProfileView }) {
  const [pending, setPending] = useState(initialPending);
  const [active, setActive] = useState(initialActive);
  const [profile, setProfile] = useState(initialProfile);
  const [profileState, setProfileState] = useState<"idle" | "saving" | "saved">("idle");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemoryView[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [newText, setNewText] = useState("");
  const [newCategory, setNewCategory] = useState("preference");
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  };

  const replace = (m: MemoryView) => {
    setActive((list) => (list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [m, ...list]));
    setResults((list) => list && list.map((x) => (x.id === m.id ? m : x)));
  };

  const review = (m: MemoryView, decision: "approve" | "reject") =>
    run(async () => {
      const { memory } = await api<{ memory: MemoryView }>(`/api/memory/${m.id}`, { method: "PATCH", body: JSON.stringify({ review: decision }) });
      setPending((list) => list.filter((x) => x.id !== m.id));
      if (decision === "approve") replace(memory);
    });

  const togglePin = (m: MemoryView) =>
    run(async () => replace((await api<{ memory: MemoryView }>(`/api/memory/${m.id}`, { method: "PATCH", body: JSON.stringify({ pinned: !m.pinned }) })).memory));

  const saveEdit = (m: MemoryView) =>
    run(async () => {
      replace((await api<{ memory: MemoryView }>(`/api/memory/${m.id}`, { method: "PATCH", body: JSON.stringify({ content: draft }) })).memory);
      setEditing(null);
    });

  const remove = (m: MemoryView) =>
    run(async () => {
      if (!window.confirm(`Delete this memory? This can't be undone.\n\n"${m.content}"`)) return;
      await api(`/api/memory/${m.id}`, { method: "DELETE" });
      setActive((list) => list.filter((x) => x.id !== m.id));
      setResults((list) => list && list.filter((x) => x.id !== m.id));
    });

  const search = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => setResults(query.trim() ? (await api<{ memories: MemoryView[] }>(`/api/memory?q=${encodeURIComponent(query.trim())}`)).memories : null));
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { memory, duplicate } = await api<{ memory: MemoryView; duplicate: boolean }>("/api/memory", { method: "POST", body: JSON.stringify({ content: newText, category: newCategory }) });
      replace(memory);
      setNewText("");
      if (duplicate) setError("ULTRON already remembers that.");
    });
  };

  const saveProfile = (e: FormEvent) => {
    e.preventDefault();
    setProfileState("saving");
    void run(async () => {
      setProfile((await api<{ profile: ProfileView }>("/api/profile", { method: "PUT", body: JSON.stringify(profile) })).profile);
      setProfileState("saved");
    }).finally(() => setProfileState((s) => (s === "saving" ? "idle" : s)));
  };

  const shown = results ?? active;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-10 px-5 pb-16 md:px-10">
      {error && (
        <p role="alert" className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          {error}
        </p>
      )}

      <section aria-labelledby="who">
        <h2 id="who" className="mb-1 text-xs uppercase tracking-widest text-muted">
          Who I am
        </h2>
        <p className="mb-3 text-xs text-muted">ULTRON reads this before every answer.</p>
        <form onSubmit={saveProfile} className="space-y-3 rounded-2xl border border-border bg-surface p-4">
          {PROFILE_FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="mb-1 block text-sm">{f.label}</span>
              {f.key === "name" ? (
                <input
                  value={profile[f.key]}
                  onChange={(e) => {
                    setProfile({ ...profile, [f.key]: e.target.value });
                    setProfileState("idle");
                  }}
                  maxLength={100}
                  placeholder={f.hint}
                  className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm placeholder:text-muted focus:border-accent/60 focus:outline-none"
                />
              ) : (
                <textarea
                  value={profile[f.key]}
                  onChange={(e) => {
                    setProfile({ ...profile, [f.key]: e.target.value });
                    setProfileState("idle");
                  }}
                  maxLength={1000}
                  rows={2}
                  placeholder={f.hint}
                  className="w-full resize-y rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm placeholder:text-muted focus:border-accent/60 focus:outline-none"
                />
              )}
            </label>
          ))}
          <div className="flex items-center gap-3">
            <button type="submit" disabled={profileState === "saving"} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {profileState === "saving" ? "Saving…" : "Save"}
            </button>
            {profileState === "saved" && (
              <span role="status" className="text-xs text-muted">
                Saved
              </span>
            )}
          </div>
        </form>
      </section>

      <section aria-labelledby="review">
        <h2 id="review" className="mb-1 text-xs uppercase tracking-widest text-muted">
          Suggested by ULTRON · {pending.length}
        </h2>
        <p className="mb-3 text-xs text-muted">Nothing here is used until you approve it.</p>
        {pending.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">No suggestions waiting.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {pending.map((m) => (
              <li key={m.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm">{m.content}</p>
                  <p className="text-xs text-muted">{m.category}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" onClick={() => void review(m, "approve")} className="rounded-full bg-accent px-3.5 py-1.5 text-xs font-medium text-white">
                    Keep
                  </button>
                  <button type="button" onClick={() => void review(m, "reject")} className="rounded-full border border-border px-3.5 py-1.5 text-xs text-muted hover:text-text">
                    Dismiss
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="memories">
        <h2 id="memories" className="mb-3 text-xs uppercase tracking-widest text-muted">
          What ULTRON remembers · {active.length}
        </h2>
        <form onSubmit={search} className="mb-3 flex gap-2">
          <label htmlFor="memory-search" className="sr-only">
            Search memories
          </label>
          <input
            id="memory-search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value) setResults(null);
            }}
            placeholder="Search by meaning, e.g. food I like"
            className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted focus:border-accent/60 focus:outline-none"
          />
          <button type="submit" className="rounded-xl border border-border px-4 py-2 text-sm text-muted hover:text-text">
            Search
          </button>
        </form>

        {shown.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">
            {results ? "Nothing matches." : "Nothing yet. Say “ULTRON, remember that…” or add one below."}
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {shown.map((m) => (
              <li key={m.id} className="p-4">
                {editing === m.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveEdit(m);
                    }}
                    className="flex gap-2"
                  >
                    <input
                      autoFocus
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      maxLength={300}
                      aria-label="Edit memory"
                      className="min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-sm focus:border-accent/60 focus:outline-none"
                    />
                    <button type="submit" className="rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-white">
                      Save
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted">
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm">
                        {m.pinned && <span className="mr-2 text-[10px] uppercase tracking-widest text-accent-bright">Pinned</span>}
                        {m.content}
                      </p>
                      <p className="text-xs text-muted">
                        {m.category} · {m.source === "inferred" ? "suggested, approved" : m.source === "manual" ? "added by you" : "you asked ULTRON"}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1 text-xs">
                      <button type="button" onClick={() => void togglePin(m)} className="rounded-full px-2 py-1 text-muted hover:text-text" aria-pressed={m.pinned}>
                        {m.pinned ? "Unpin" : "Pin"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(m.id);
                          setDraft(m.content);
                        }}
                        className="rounded-full px-2 py-1 text-muted hover:text-text"
                      >
                        Edit
                      </button>
                      <button type="button" onClick={() => void remove(m)} className="rounded-full px-2 py-1 text-muted hover:text-accent-bright">
                        Delete
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={add} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <label htmlFor="new-memory" className="sr-only">
            New memory
          </label>
          <input
            id="new-memory"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            maxLength={300}
            placeholder="Add something ULTRON should remember"
            className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted focus:border-accent/60 focus:outline-none"
          />
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            aria-label="Category"
            className="rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-accent/60 focus:outline-none"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button type="submit" disabled={newText.trim().length < 3} className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-30">
            Add
          </button>
        </form>
      </section>
    </div>
  );
}

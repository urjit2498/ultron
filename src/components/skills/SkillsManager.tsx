"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export type SkillView = { id: string; name: string; description: string; instructions: string; triggers: string[]; allowedTools: string[]; enabled: boolean; lastRunAt: string | null };
export type ToolOption = { name: string; label: string; risk: "read" | "internal" | "write" | "sensitive" };

const RISK_LABEL: Record<ToolOption["risk"], string> = { read: "reads", internal: "saves to ULTRON", write: "asks your OK", sensitive: "always asks" };
const EMPTY = { name: "", description: "", instructions: "", triggers: "", allowedTools: [] as string[], enabled: true };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  if (!response.ok && response.status !== 204) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Something went wrong.");
  }
  return (response.status === 204 ? null : await response.json()) as T;
}

/** List, create, edit, enable/disable and delete skills. "Run" opens Home and says the first trigger. */
export function SkillsManager({ initial, tools }: { initial: SkillView[]; tools: ToolOption[] }) {
  const [skills, setSkills] = useState(initial);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const open = (skill?: SkillView) => {
    setError(null);
    setEditing(skill?.id ?? "new");
    setForm(skill ? { name: skill.name, description: skill.description, instructions: skill.instructions, triggers: skill.triggers.join(", "), allowedTools: skill.allowedTools, enabled: skill.enabled } : EMPTY);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body = JSON.stringify({ ...form, triggers: form.triggers.split(",").map((t) => t.trim()).filter(Boolean) });
    try {
      const { skill } = editing === "new" ? await api<{ skill: SkillView }>("/api/skills", { method: "POST", body }) : await api<{ skill: SkillView }>(`/api/skills/${editing}`, { method: "PATCH", body });
      setSkills((list) => [...list.filter((s) => s.id !== skill.id), skill].sort((a, b) => a.name.localeCompare(b.name)));
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(skill: SkillView) {
    try {
      const { skill: updated } = await api<{ skill: SkillView }>(`/api/skills/${skill.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !skill.enabled }) });
      setSkills((list) => list.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update.");
    }
  }

  async function remove(skill: SkillView) {
    if (!window.confirm(`Delete the skill "${skill.name}"? This can't be undone.`)) return;
    try {
      await api(`/api/skills/${skill.id}`, { method: "DELETE" });
      setSkills((list) => list.filter((s) => s.id !== skill.id));
      if (editing === skill.id) setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete.");
    }
  }

  const toolLabel = (name: string) => tools.find((t) => t.name === name)?.label ?? name;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-5 pb-16 md:px-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted">Say a skill&apos;s trigger phrase (or type it) and ULTRON follows its steps, using only the tools you allow. Anything that changes your calendar still asks for your OK.</p>
        <button type="button" onClick={() => open()} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white">
          New skill
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          {error}
        </p>
      )}

      {editing && (
        <form onSubmit={save} aria-label={editing === "new" ? "New skill" : "Edit skill"} className="space-y-4 rounded-2xl border border-accent/40 bg-surface p-5">
          <label className="block">
            <span className="mb-1 block text-sm">Name</span>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={60} placeholder="Prepare for my next meeting" className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm focus:border-accent/60 focus:outline-none" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm">What it&apos;s for</span>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={200} placeholder="One line shown on the dashboard" className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm focus:border-accent/60 focus:outline-none" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm">Trigger phrases</span>
            <input value={form.triggers} onChange={(e) => setForm({ ...form, triggers: e.target.value })} placeholder="prepare for my next meeting, next meeting prep" className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm focus:border-accent/60 focus:outline-none" />
            <span className="mt-1 block text-xs text-muted">Separate with commas. Anything you say after the phrase (like a link) is passed to the skill.</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm">Steps</span>
            <textarea required value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} rows={6} maxLength={4000} placeholder={"1. Find my next meeting.\n2. Tell me who it's with and when.\n3. Give me two talking points."} className="w-full resize-y rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm focus:border-accent/60 focus:outline-none" />
          </label>
          <fieldset>
            <legend className="mb-2 text-sm">Tools it may use</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {tools.map((t) => (
                <label key={t.name} className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.allowedTools.includes(t.name)}
                    onChange={(e) => setForm({ ...form, allowedTools: e.target.checked ? [...form.allowedTools, t.name] : form.allowedTools.filter((n) => n !== t.name) })}
                    className="mt-1 accent-[var(--color-accent)]"
                  />
                  <span>
                    {t.label}
                    <span className={`block text-[11px] ${t.risk === "write" || t.risk === "sensitive" ? "text-warn" : "text-muted"}`}>{RISK_LABEL[t.risk]}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="accent-[var(--color-accent)]" />
            On
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {saving ? "Saving…" : "Save skill"}
            </button>
            <button type="button" onClick={() => setEditing(null)} className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
              Cancel
            </button>
          </div>
        </form>
      )}

      {skills.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted">No skills yet. Create one, like &ldquo;Prepare for my next meeting&rdquo;.</p>
      ) : (
        <ul className="space-y-3">
          {skills.map((s) => (
            <li key={s.id} className={`rounded-2xl border bg-surface p-4 ${s.enabled ? "border-border" : "border-border/50 opacity-70"}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-medium">{s.name}</h2>
                  {s.description && <p className="text-sm text-muted">{s.description}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5 text-xs">
                  {s.enabled && s.triggers[0] && (
                    <Link href={`/?say=${encodeURIComponent(s.triggers[0])}`} className="rounded-full bg-accent-soft px-3 py-1.5 text-text hover:bg-accent/30">
                      Run
                    </Link>
                  )}
                  <button type="button" onClick={() => void toggle(s)} aria-pressed={s.enabled} className="rounded-full border border-border px-3 py-1.5 text-muted hover:text-text">
                    {s.enabled ? "Turn off" : "Turn on"}
                  </button>
                  <button type="button" onClick={() => open(s)} className="rounded-full border border-border px-3 py-1.5 text-muted hover:text-text">
                    Edit
                  </button>
                  <button type="button" onClick={() => void remove(s)} className="rounded-full border border-border px-3 py-1.5 text-muted hover:text-accent-bright">
                    Delete
                  </button>
                </div>
              </div>
              {s.triggers.length > 0 && (
                <p className="mt-3 text-sm">
                  <span className="text-muted">Say </span>
                  {s.triggers.map((t, i) => (
                    <span key={t}>
                      {i > 0 && <span className="text-muted"> or </span>}&ldquo;{t}&rdquo;
                    </span>
                  ))}
                </p>
              )}
              <p className="mt-2 text-xs text-muted">Uses: {s.allowedTools.length ? s.allowedTools.map(toolLabel).join(" · ") : "no tools"}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

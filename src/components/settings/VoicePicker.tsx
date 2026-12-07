"use client";

import { useEffect, useState } from "react";

type Voice = { id: string; name: string; description: string | null; previewUrl: string | null };
type VoicesResponse = { selected: string; defaultVoiceId: string; voices: Voice[]; error?: string };

/** Lists the voices the ElevenLabs key can see; falls back to showing the configured voice. */
export function VoicePicker() {
  const [data, setData] = useState<VoicesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/voice/voices")
      .then(async (r) => {
        const body = (await r.json()) as VoicesResponse & { error?: string };
        if (cancelled) return;
        if (!r.ok) setLoadError(body.error ?? "Couldn't load voices.");
        else setData(body);
      })
      .catch(() => !cancelled && setLoadError("Couldn't load voices."));
    return () => {
      cancelled = true;
    };
  }, []);

  async function choose(voiceId: string) {
    if (!data || voiceId === data.selected) return;
    setSaving(true);
    setSaved(null);
    const r = await fetch("/api/voice/voices", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voiceId }) }).catch(() => null);
    setSaving(false);
    if (r?.ok) {
      setData({ ...data, selected: voiceId });
      setSaved("Saved");
    } else setSaved("Couldn't save");
  }

  if (loadError) return <p className="text-sm text-muted">{loadError}</p>;
  if (!data) return <p className="text-sm text-muted">Loading voices…</p>;

  const selectedName = data.voices.find((v) => v.id === data.selected)?.name;

  return (
    <div className="space-y-3">
      <p className="text-sm">
        Speaking as <span className="font-medium">{selectedName ?? (data.selected === data.defaultVoiceId ? "the default voice" : "a custom voice")}</span>
        <span className="ml-2 font-mono text-xs text-muted">{data.selected}</span>
      </p>
      {data.error && <p className="text-xs text-muted">{data.error}</p>}
      {data.voices.length > 0 && (
        <label className="block">
          <span className="sr-only">Voice</span>
          <select
            value={data.selected}
            disabled={saving}
            onChange={(e) => void choose(e.target.value)}
            className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm focus:border-accent/60 focus:outline-none"
          >
            {!data.voices.some((v) => v.id === data.selected) && <option value={data.selected}>Current ({data.selected})</option>}
            {data.voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
                {v.id === data.defaultVoiceId ? " (default)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {saved && <p className="text-xs text-muted" role="status">{saved}</p>}
    </div>
  );
}

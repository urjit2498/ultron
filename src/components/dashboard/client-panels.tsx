"use client";

import { useEffect, useState } from "react";
import { sendCommand, type Command } from "@/components/assistant/commands";
import { useLocation } from "@/components/assistant/useLocation";
import { Panel } from "./Panel";

const COMMANDS: { label: string; hint: string; command: Command }[] = [
  { label: "Talk to ULTRON", hint: "Hands-free voice", command: { kind: "voice" } },
  { label: "Plan my day", hint: "Calendar and priorities", command: { kind: "ask", text: "What's my plan for today?" } },
  { label: "Daily briefing", hint: "Read it to me", command: { kind: "ask", text: "Give me my morning brief." } },
  { label: "Remember something", hint: "Saved to memory", command: { kind: "compose", text: "Remember that " } },
  { label: "Summarise a video", hint: "Paste a YouTube link", command: { kind: "compose", text: "Summarise this video: " } },
];

export function QuickCommandsPanel({ id }: { id: string }) {
  return (
    <Panel id={id} title="Quick commands">
      <ul className="grid grid-cols-1 gap-2">
        {COMMANDS.map((c) => (
          <li key={c.label}>
            <button
              type="button"
              onClick={() => {
                sendCommand(c.command);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="group flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-left transition-colors hover:border-accent/50 hover:bg-accent-soft"
            >
              <span>
                <span className="block text-sm">{c.label}</span>
                <span className="block text-[11px] text-muted">{c.hint}</span>
              </span>
              <span className="text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent-bright" aria-hidden="true">
                →
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

type Weather = { tempC: number; feelsC: number | null; summary: string; area: string | null };

/** Location and weather for the bottom bar. Hidden when location is denied or unsupported. */
export function WeatherChip() {
  const { permission, request } = useLocation();
  const [weather, setWeather] = useState<Weather | null>(null);

  useEffect(() => {
    if (permission !== "granted") return;
    let cancelled = false;
    void request(6000).then(async (loc) => {
      if (!loc || cancelled) return;
      const r = await fetch(`/api/weather?lat=${loc.latitude.toFixed(3)}&lon=${loc.longitude.toFixed(3)}`).catch(() => null);
      if (r?.ok && !cancelled) setWeather((await r.json()) as Weather);
    });
    return () => {
      cancelled = true;
    };
  }, [permission, request]);

  if (permission === "denied" || permission === "unsupported" || permission === "unknown") return null;
  if (permission === "prompt")
    return (
      <button type="button" onClick={() => void request()} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted hover:text-text">
        Allow location for weather
      </button>
    );
  if (!weather) return <span className="text-xs text-muted">Locating…</span>;
  return (
    <div className="leading-tight">
      <p className="text-sm">
        <span className="font-mono tabular-nums">{weather.tempC}°</span> <span className="text-muted">{weather.summary}</span>
      </p>
      {weather.area && <p className="max-w-[14rem] truncate text-[11px] text-muted">{weather.area}</p>}
    </div>
  );
}

export function BriefingButton() {
  return (
    <button
      type="button"
      onClick={() => sendCommand({ kind: "ask", text: "Give me my morning brief." })}
      className="rounded-full border border-border px-3.5 py-2 text-xs text-muted hover:border-accent/50 hover:text-text"
    >
      Daily briefing
    </button>
  );
}

/** Runs a skill from the dashboard by asking ULTRON its trigger phrase. */
export function SkillButton({ name, trigger }: { name: string; trigger: string | null }) {
  return (
    <button
      type="button"
      disabled={!trigger}
      onClick={() => {
        if (!trigger) return;
        sendCommand({ kind: "ask", text: trigger });
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
      className="group flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-left transition-colors hover:border-accent/50 hover:bg-accent-soft disabled:opacity-50"
    >
      <span className="min-w-0">
        <span className="block truncate text-sm">{name}</span>
        {trigger && <span className="block truncate text-[11px] text-muted">Say &ldquo;{trigger}&rdquo;</span>}
      </span>
      <span className="text-muted group-hover:text-accent-bright" aria-hidden="true">
        ▸
      </span>
    </button>
  );
}

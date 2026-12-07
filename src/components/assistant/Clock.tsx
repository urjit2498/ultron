"use client";

import { useSyncExternalStore } from "react";

// One shared minute ticker for any clocks on the page.
let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => {
    now = Date.now();
    listeners.forEach((l) => l());
  }, 15_000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Date and time in the device's zone. Renders nothing on the server to avoid a mismatch. */
export function Clock() {
  const t = useSyncExternalStore(subscribe, () => now, () => 0);
  if (!t) return <div className="h-10" aria-hidden="true" />;
  const date = new Date(t);
  return (
    <div className="leading-tight">
      <p className="font-mono text-2xl tabular-nums tracking-wider text-text md:text-3xl">
        {new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)}
      </p>
      <p className="text-[11px] uppercase tracking-[0.25em] text-muted">{new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(date)}</p>
    </div>
  );
}

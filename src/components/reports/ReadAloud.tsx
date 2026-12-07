"use client";

import { useEffect, useRef, useState } from "react";
import { SentenceChunker } from "@/lib/voice/sentences";

/** Reads a report aloud in the chosen ElevenLabs voice, one sentence at a time, via /api/voice/speak. */
export function ReadAloud({ text, voiceEnabled }: { text: string; voiceEnabled: boolean }) {
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const stop = useRef<() => void>(() => undefined);

  useEffect(() => () => stop.current(), []);

  if (!voiceEnabled) return null;

  async function play() {
    if (state === "playing" || state === "loading") return stop.current();
    const controller = new AbortController();
    let audio: HTMLAudioElement | null = null;
    stop.current = () => {
      controller.abort();
      audio?.pause();
      setState("idle");
    };
    setState("loading");
    const chunker = new SentenceChunker();
    const chunks = [...chunker.push(text), ...chunker.flush()];
    // Fetch one ahead so there's no gap between sentences.
    const fetchChunk = (t: string) =>
      fetch("/api/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: t }), signal: controller.signal }).then((r) =>
        r.ok ? r.blob() : Promise.reject(new Error("speak failed")),
      );
    try {
      let next = chunks[0] ? fetchChunk(chunks[0]) : null;
      for (let i = 0; next; i++) {
        const blob = await next;
        next = chunks[i + 1] ? fetchChunk(chunks[i + 1]!) : null;
        if (controller.signal.aborted) return;
        audio = new Audio(URL.createObjectURL(blob));
        setState("playing");
        await new Promise<void>((resolve, reject) => {
          audio!.onended = () => resolve();
          audio!.onerror = () => reject(new Error("playback failed"));
          audio!.play().catch(reject);
        });
        URL.revokeObjectURL(audio.src);
      }
      setState("idle");
    } catch {
      if (!controller.signal.aborted) setState("error");
    }
  }

  return (
    <button type="button" onClick={() => void play()} className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text" aria-pressed={state === "playing"}>
      {state === "playing" || state === "loading" ? "Stop" : state === "error" ? "Couldn't play · try again" : "Read aloud"}
    </button>
  );
}

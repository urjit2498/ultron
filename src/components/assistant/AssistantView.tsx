"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { Orb, type OrbState } from "@/components/orb/Orb";
import { VoiceEngine } from "@/components/voice/voice-engine";
import { readEvents } from "@/lib/chat-events";
import { parseDecision } from "@/lib/decision";
import { BargeInDetector, VoiceActivityDetector } from "@/lib/voice/vad";
import { SentenceChunker } from "@/lib/voice/sentences";
import { Clock } from "./Clock";
import { COMMAND_EVENT, type Command } from "./commands";
import { useLocation } from "./useLocation";

export type TranscriptEntry = { id: string; role: "user" | "assistant"; content: string; voice?: boolean };

type Props = {
  initialConversationId?: string;
  initialTranscript?: TranscriptEntry[];
  /** Server says ElevenLabs is configured. The browser still needs mic support. */
  voiceEnabled?: boolean;
  /** Bottom-bar slots beside the Talk pill (e.g. weather on the left, briefing on the right). */
  bottomLeft?: ReactNode;
  bottomRight?: ReactNode;
  /** Text to pre-fill in the keyboard (e.g. a skill's trigger from the Skills page). Never sent automatically. */
  initialCompose?: string;
};

/** Where the hands-free loop is. "off" means no session; typed questions still work. */
type Phase = "off" | "listening" | "transcribing" | "thinking" | "speaking";

const CAPTION_FADE_MS = 6000;
const noSubscribe = () => () => undefined;
let ids = 0;
const nextId = () => `local-${++ids}`;

const HINT: Record<Phase, string> = {
  off: "Tap the orb to talk",
  listening: "Listening…",
  transcribing: "Got it…",
  thinking: "Thinking…",
  speaking: "Speaking · talk to interrupt",
};

export function AssistantView({ initialConversationId, initialTranscript = [], voiceEnabled = false, bottomLeft, bottomRight, initialCompose }: Props) {
  const [phase, setPhase] = useState<Phase>("off");
  const [error, setError] = useState<string | null>(null);
  const [youSaid, setYouSaid] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [captionVisible, setCaptionVisible] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>(initialTranscript);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(!!initialCompose);
  const [typed, setTyped] = useState(initialCompose ?? "");
  const [approval, setApproval] = useState<{ id: string; description: string } | null>(null);
  const approvalRef = useRef<{ id: string; description: string } | null>(null);

  const micSupported = useSyncExternalStore(noSubscribe, VoiceEngine.supported, () => false);
  const voiceReady = voiceEnabled && micSupported;
  const location = useLocation();
  const locationForTurn = location.forTurn;

  const phaseRef = useRef<Phase>("off");
  const conversationRef = useRef(initialConversationId);
  const engineRef = useRef<VoiceEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const turnRef = useRef(0);
  const vad = useRef(new VoiceActivityDetector());
  const barge = useRef(new BargeInDetector());
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const orbEl = useRef<HTMLDivElement | null>(null);

  const go = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const beginListening = useCallback(() => {
    const engine = engineRef.current;
    if (!engine?.micOpen) return go("off");
    vad.current.reset(performance.now());
    engine.startClip();
    go("listening");
  }, [go]);

  // ---- Turn: send text to the brain, stream the reply, speak it when voice ----------------

  const runTurn = useCallback(
    async (text: string, mode: "text" | "voice") => {
      const turn = ++turnRef.current;
      const engine = engineRef.current;
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
      setError(null);
      setActivity(null);
      setYouSaid(text);
      setReply("");
      setCaptionVisible(true);
      go("thinking");
      barge.current.reset();

      const userEntry: TranscriptEntry = { id: nextId(), role: "user", content: text, voice: mode === "voice" };
      const replyId = nextId();
      setTranscript((t) => [...t, userEntry]);

      const controller = new AbortController();
      abortRef.current = controller;
      const speak = mode === "voice" && engine ? new SentenceChunker() : null;
      let full = "";
      let failed = false;

      try {
        const loc = await locationForTurn();
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: conversationRef.current, message: text, inputMode: mode, ...(loc ? { location: loc } : {}) }),
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          failed = true;
          if (response.status === 404) conversationRef.current = undefined;
          setError(
            response.status === 401 ? "Your session has ended. Sign in again." : response.status === 503 ? "ULTRON isn't fully configured. Check Settings." : "That didn't go through. Try again.",
          );
        } else {
          for await (const event of readEvents(response.body)) {
            if (turn !== turnRef.current) break;
            if (event.type === "conversation") conversationRef.current = event.id;
            else if (event.type === "tool") setActivity(event.status === "ran" ? (event.description ?? null) : null);
            else if (event.type === "skill") setActivity(`Running skill: ${event.name}`);
            else if (event.type === "approval") {
              approvalRef.current = { id: event.id, description: event.description };
              setApproval(approvalRef.current);
            }
            else if (event.type === "error") {
              failed = true;
              setError(event.message);
            } else if (event.type === "text") {
              setActivity(null);
              full += event.delta;
              setReply(full);
              for (const chunk of speak?.push(event.delta) ?? []) engine?.speak(chunk);
            }
          }
          if (turn === turnRef.current) for (const chunk of speak?.flush() ?? []) engine?.speak(chunk);
        }
      } catch {
        if (!controller.signal.aborted) {
          failed = true;
          setError("Connection lost. Try again.");
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }

      if (full) setTranscript((t) => [...t, { id: replyId, role: "assistant", content: full }]);
      if (turn !== turnRef.current) return; // interrupted: a newer turn owns the UI now
      if (speak && engine && !failed) await engine.whenDrained();
      if (turn !== turnRef.current) return;

      setActivity(null);
      fadeTimer.current = setTimeout(() => setCaptionVisible(false), CAPTION_FADE_MS);
      if (engine?.micOpen) beginListening();
      else go("off");
    },
    [go, beginListening, locationForTurn],
  );

  // ---- Hands-free session -----------------------------------------------------------------

  /** Sends the owner's yes/no for the pending action; ULTRON says the outcome. */
  const decideApproval = useCallback(
    async (decision: "approve" | "reject", spoken: boolean) => {
      const pending = approvalRef.current;
      if (!pending) return;
      const turn = ++turnRef.current;
      approvalRef.current = null;
      setApproval(null);
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
      setError(null);
      setCaptionVisible(true);
      setReply("");
      go("thinking");
      let message = "That didn't go through. Try again.";
      try {
        const response = await fetch(`/api/approvals/${pending.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) });
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        if (body?.message) message = body.message;
      } catch {
        // keep the generic message
      }
      if (turn !== turnRef.current) return;
      setReply(message);
      setTranscript((t) => [...t, { id: nextId(), role: "assistant", content: message }]);
      const engine = engineRef.current;
      if (spoken && engine) {
        engine.speak(message);
        await engine.whenDrained();
        if (turn !== turnRef.current) return;
      }
      fadeTimer.current = setTimeout(() => setCaptionVisible(false), CAPTION_FADE_MS);
      if (engine?.micOpen) beginListening();
      else go("off");
    },
    [go, beginListening],
  );

  const endSession = useCallback(() => {
    turnRef.current++;
    abortRef.current?.abort();
    engineRef.current?.interrupt();
    engineRef.current?.closeMic();
    go("off");
  }, [go]);

  const finishUtterance = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const turn = ++turnRef.current;
    go("transcribing");
    const clip = await engine.stopClip();
    if (turn !== turnRef.current) return;
    if (!clip) return beginListening();
    try {
      const form = new FormData();
      form.append("audio", clip);
      const response = await fetch("/api/voice/transcribe", { method: "POST", body: form });
      const body = (await response.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (turn !== turnRef.current) return;
      if (!response.ok) {
        setError(body?.error ?? "Couldn't hear that clearly.");
        return beginListening();
      }
      if (!body?.text) return beginListening();
      const decision = approvalRef.current ? parseDecision(body.text) : null;
      if (decision) {
        setYouSaid(body.text);
        await decideApproval(decision, true);
        return;
      }
      await runTurn(body.text, "voice");
    } catch {
      if (turn === turnRef.current) {
        setError("Couldn't reach transcription. Try again.");
        beginListening();
      }
    }
  }, [beginListening, go, runTurn, decideApproval]);

  /** The owner spoke over ULTRON: stop everything and listen. */
  const bargeIn = useCallback(() => {
    turnRef.current++;
    abortRef.current?.abort();
    engineRef.current?.interrupt();
    beginListening();
  }, [beginListening]);

  // Mic frames arrive ~60×/s from the engine; route them through refs so callbacks stay current.
  const frameHandler = useRef<(level: number, now: number) => void>(() => undefined);
  useEffect(() => {
    frameHandler.current = (level, now) => {
      const p = phaseRef.current;
      if (p === "listening") {
        const event = vad.current.update(level, now);
        if (event === "speech-end") void finishUtterance();
        else if (event === "idle-timeout") endSession();
      } else if ((p === "speaking" || p === "thinking") && barge.current.update(level, now)) {
        bargeIn();
      }
    };
  }, [finishUtterance, endSession, bargeIn]);

  useEffect(() => {
    if (!voiceEnabled || !VoiceEngine.supported()) return;
    const engine = new VoiceEngine({
      onSpeakingChange: (speaking) => {
        if (speaking && phaseRef.current === "thinking") {
          barge.current.reset();
          go("speaking");
        }
      },
      onMicFrame: (level, now) => frameHandler.current(level, now),
      onError: (message) => setError(message),
    });
    engine.setLevelTarget(orbEl.current);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [voiceEnabled, go]);

  const setOrb = useCallback((el: HTMLDivElement | null) => {
    orbEl.current = el;
    engineRef.current?.setLevelTarget(el);
  }, []);

  useEffect(() => () => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    abortRef.current?.abort();
  }, []);

  async function onOrb() {
    setError(null);
    if (!voiceReady) {
      setKeyboardOpen(true);
      return;
    }
    if (phaseRef.current !== "off") return endSession();
    const engine = engineRef.current;
    if (!engine) return;
    try {
      await engine.openMic();
      beginListening();
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      setError(denied ? "Microphone access is blocked. Allow it in the browser's site settings, or type instead." : "Couldn't start the microphone.");
      go("off");
    }
  }

  function onType(e: FormEvent) {
    e.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped("");
    turnRef.current++;
    abortRef.current?.abort();
    engineRef.current?.interrupt();
    engineRef.current?.discardClip();
    const decision = approvalRef.current ? parseDecision(text) : null;
    if (decision) {
      setYouSaid(text);
      void decideApproval(decision, false);
      return;
    }
    void runTurn(text, "text");
  }

  // Quick commands elsewhere on the page talk to the assistant through a window event.
  const commandRef = useRef<(c: Command) => void>(() => undefined);
  useEffect(() => {
    commandRef.current = (command) => {
      if (command.kind === "voice") return void onOrb();
      if (command.kind === "compose") {
        setKeyboardOpen(true);
        setTyped(command.text);
        return;
      }
      turnRef.current++;
      abortRef.current?.abort();
      engineRef.current?.interrupt();
      void runTurn(command.text, voiceReady ? "voice" : "text");
    };
  });
  useEffect(() => {
    const onCommand = (e: Event) => commandRef.current((e as CustomEvent<Command>).detail);
    window.addEventListener(COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(COMMAND_EVENT, onCommand);
  }, []);

  function newConversation() {
    endSession();
    conversationRef.current = undefined;
    setTranscript([]);
    setYouSaid(null);
    setReply("");
    setHistoryOpen(false);
  }

  const orbState: OrbState =
    error && phase === "off" ? "error" : approval && phase === "off" ? "awaiting-approval" : phase === "off" ? "idle" : phase === "transcribing" ? "thinking" : phase;
  const label = error && phase === "off" ? "Something went wrong" : approval && (phase === "off" || phase === "listening") ? "Waiting for your OK · say yes or no" : HINT[phase];

  return (
    <div className="relative flex min-h-dvh flex-1 flex-col overflow-hidden xl:min-h-0">
      <div className="flex items-center justify-between gap-2 px-4 pt-4 md:px-8 md:pt-6 xl:px-[22.5rem]">
        <Clock />
        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className="rounded-full border border-border px-3.5 py-1.5 text-xs text-muted transition-colors hover:text-text"
          aria-haspopup="dialog"
        >
          History{transcript.length ? ` · ${Math.ceil(transcript.length / 2)}` : ""}
        </button>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6 pb-40 md:pb-32">
        <button type="button" onClick={() => void onOrb()} aria-label={phase === "off" ? "Start talking to ULTRON" : "End conversation"} className="rounded-full">
          <Orb state={orbState} size="xl" levelRef={setOrb} />
        </button>

        <p className="text-xs uppercase tracking-[0.3em] text-muted" aria-live="polite">
          {label}
        </p>

        <div className={`min-h-28 w-full max-w-2xl text-center transition-opacity duration-700 ${captionVisible || phase !== "off" ? "opacity-100" : "opacity-0"}`} aria-live="polite">
          {youSaid && <p className="mb-3 text-sm text-muted md:text-base">&ldquo;{youSaid}&rdquo;</p>}
          {reply && <p className="text-lg leading-relaxed text-text md:text-2xl md:leading-relaxed">{reply}</p>}
          {activity && !reply && <p className="text-sm text-muted">{activity}</p>}
        </div>

        {approval && (
          <div role="dialog" aria-label="Confirm action" className="w-full max-w-md rounded-2xl border border-warn/40 bg-surface px-5 py-4 text-center">
            <p className="mb-1 text-[11px] uppercase tracking-widest text-warn">Needs your OK</p>
            <p className="text-sm leading-relaxed">{approval.description}</p>
            <div className="mt-3 flex justify-center gap-2">
              <button type="button" onClick={() => void decideApproval("approve", phase !== "off")} className="rounded-full bg-accent px-5 py-1.5 text-sm font-medium text-white">
                Approve
              </button>
              <button type="button" onClick={() => void decideApproval("reject", phase !== "off")} className="rounded-full border border-border px-5 py-1.5 text-sm text-muted hover:text-text">
                Cancel
              </button>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="max-w-md rounded-lg border border-accent/40 bg-accent-soft px-4 py-2 text-center text-sm">
            {error}
          </p>
        )}

        {location.shouldAsk && (
          <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-4 text-center sm:flex-row sm:text-left">
            <p className="text-sm text-muted">Allow location so ULTRON can answer distance and nearby questions. It&apos;s sent only with your questions and never stored.</p>
            <div className="flex shrink-0 gap-2">
              <button type="button" onClick={() => void location.request()} className="rounded-full bg-accent px-4 py-1.5 text-sm font-medium text-white">
                Allow
              </button>
              <button type="button" onClick={location.dismiss} className="rounded-full border border-border px-4 py-1.5 text-sm text-muted">
                Not now
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="absolute inset-x-0 bottom-20 grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 md:bottom-6 md:px-8">
        {/* Phones: just the Talk pill; weather and briefing live in the panels below. */}
        <div className="hidden min-w-0 justify-self-start md:block">{bottomLeft}</div>
        {keyboardOpen ? (
          <form onSubmit={onType} className="col-span-3 row-start-1 flex w-full max-w-xl items-center gap-2 justify-self-center rounded-full border border-border bg-surface/95 p-1.5 pl-4 backdrop-blur focus-within:border-accent/60 md:col-span-1 md:w-[36rem]">
            <label htmlFor="type-input" className="sr-only">
              Type to ULTRON
            </label>
            <input
              id="type-input"
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              maxLength={8000}
              placeholder="Type instead…"
              className="min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-muted focus:outline-none"
            />
            <button type="submit" disabled={!typed.trim()} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-30">
              Ask
            </button>
            <button type="button" onClick={() => setKeyboardOpen(false)} aria-label="Close keyboard" className="grid size-9 place-items-center rounded-full text-muted hover:text-text">
              ✕
            </button>
          </form>
        ) : (
          <div className="flex items-center gap-2 justify-self-center">
            <button
              type="button"
              onClick={() => void onOrb()}
              className={`talk-pill whitespace-nowrap rounded-full px-6 py-3 text-sm font-medium tracking-[0.18em] uppercase transition-colors md:px-9 md:py-3.5 ${
                phase === "off" ? "border border-accent/60 bg-accent-soft text-text hover:bg-accent/30" : "border border-accent bg-accent text-white"
              }`}
            >
              {phase === "off" ? (voiceReady ? "Talk to ULTRON" : "Ask ULTRON") : "End"}
            </button>
            <button type="button" onClick={() => setKeyboardOpen(true)} aria-label="Type instead" className="grid size-11 place-items-center rounded-full border border-border bg-surface/80 text-muted backdrop-blur hover:text-text">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" className="size-5" aria-hidden="true">
                <rect x="2.5" y="6" width="19" height="12" rx="2" />
                <path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7 14h10" />
              </svg>
            </button>
          </div>
        )}
        <div className="hidden min-w-0 justify-self-end md:block">{bottomRight}</div>
      </div>

      {historyOpen && (
        <div className="fixed inset-0 z-30 flex justify-end bg-black/60 backdrop-blur-sm" onClick={() => setHistoryOpen(false)}>
          <aside
            role="dialog"
            aria-label="Conversation history"
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col border-l border-border bg-bg"
          >
            <header className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-sm font-medium">History</h2>
              <div className="flex gap-2">
                <button type="button" onClick={newConversation} className="rounded-full border border-border px-3 py-1 text-xs text-muted hover:text-text">
                  New conversation
                </button>
                <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close history" className="rounded-full px-2 text-muted hover:text-text">
                  ✕
                </button>
              </div>
            </header>
            <ol className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
              {transcript.length === 0 && <li className="text-sm text-muted">Nothing yet. Tap the orb and ask something.</li>}
              {transcript.map((entry) => (
                <li key={entry.id} className={entry.role === "user" ? "text-sm text-muted" : "text-[15px] leading-relaxed"}>
                  <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted/70">
                    {entry.role === "user" ? (entry.voice ? "You · spoken" : "You") : "ULTRON"}
                  </span>
                  <span className="whitespace-pre-wrap">{entry.content}</span>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      )}
    </div>
  );
}

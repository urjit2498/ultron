"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";
import { Orb, type OrbState } from "@/components/orb/Orb";
import { VoiceEngine } from "@/components/voice/voice-engine";
import { readEvents } from "@/lib/chat-events";
import { SentenceChunker } from "@/lib/voice/sentences";

export type ChatMessageView = { id: string; role: "user" | "assistant"; content: string; voice?: boolean };

type Props = {
  initialConversationId?: string;
  initialMessages?: ChatMessageView[];
  /** Server says ElevenLabs is configured. The browser still needs mic support. */
  voiceEnabled?: boolean;
};

type Mode = "text" | "voice";

const noSubscribe = () => () => undefined;

let localIds = 0;
const nextId = () => `local-${++localIds}`;

export function ChatPanel({ initialConversationId, initialMessages = [], voiceEnabled = false }: Props) {
  const [conversationId, setConversationId] = useState(initialConversationId);
  const [messages, setMessages] = useState<ChatMessageView[]>(initialMessages);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<string | null>(null);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);
  // Browser capability, read after hydration (the server always reports false).
  const micSupported = useSyncExternalStore(noSubscribe, VoiceEngine.supported, () => false);

  const abortRef = useRef<AbortController | null>(null);
  const engineRef = useRef<VoiceEngine | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const conversationRef = useRef(conversationId);
  conversationRef.current = conversationId;

  const busy = transcribing || streaming;
  const orb: OrbState = recording ? "listening" : speaking ? "speaking" : busy ? "thinking" : failed ? "error" : "idle";
  const voiceReady = voiceEnabled && micSupported;

  const finishRecordingRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!voiceEnabled || !VoiceEngine.supported()) return;
    const engine = new VoiceEngine({
      onSpeakingChange: setSpeaking,
      onAutoStop: () => finishRecordingRef.current(),
      onError: (message) => {
        setError(message);
        setFailed(true);
      },
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [voiceEnabled]);

  // Point the engine's level meter at whichever orb is mounted (large when empty, small in a thread).
  const setOrbEl = useCallback((el: HTMLDivElement | null) => {
    orbRef.current = el;
    engineRef.current?.setLevelTarget(el);
  }, []);
  useEffect(() => {
    engineRef.current?.setLevelTarget(orbRef.current);
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(async (text: string, mode: Mode) => {
    const message = text.trim();
    if (!message) return;

    setError(null);
    setFailed(false);
    setActivity(null);
    setStreaming(true);
    const assistantId = nextId();
    setMessages((m) => [...m, { id: nextId(), role: "user", content: message, voice: mode === "voice" }, { id: assistantId, role: "assistant", content: "" }]);

    const controller = new AbortController();
    abortRef.current = controller;
    const chunker = mode === "voice" && engineRef.current ? new SentenceChunker() : null;
    let ok = true;

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: conversationRef.current, message, inputMode: mode }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        ok = false;
        setError(
          response.status === 401
            ? "Your session has ended. Sign in again."
            : response.status === 503
              ? "ULTRON isn't fully configured yet. Check Settings."
              : response.status === 404
                ? "That conversation no longer exists."
                : "Request failed. Try again.",
        );
        if (response.status === 404) setConversationId(undefined);
        return;
      }

      for await (const event of readEvents(response.body)) {
        switch (event.type) {
          case "conversation":
            setConversationId(event.id);
            break;
          case "text":
            setActivity(null);
            setMessages((m) => m.map((msg) => (msg.id === assistantId ? { ...msg, content: msg.content + event.delta } : msg)));
            for (const chunk of chunker?.push(event.delta) ?? []) engineRef.current?.speak(chunk);
            break;
          case "tool":
            setActivity(event.status === "ran" ? (event.description ?? `Used ${event.name}`) : `Couldn't use ${event.name}`);
            break;
          case "error":
            ok = false;
            setError(event.message);
            break;
          case "done":
            break;
        }
      }
      if (ok && !controller.signal.aborted) for (const chunk of chunker?.flush() ?? []) engineRef.current?.speak(chunk);
    } catch (err) {
      ok = controller.signal.aborted;
      if (!ok) setError("Connection lost. Try again.");
      else console.debug("chat request aborted", err);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setActivity(null);
      setMessages((m) => m.filter((msg) => !(msg.id === assistantId && msg.content === "")));
      setStreaming(false);
      setFailed(!ok);
    }
  }, []);

  /** Stops everything in flight: recording, the model reply and speech. */
  const interrupt = useCallback(() => {
    abortRef.current?.abort();
    engineRef.current?.interrupt();
    engineRef.current?.cancelRecording();
    setRecording(false);
    setTranscribing(false);
  }, []);

  const finishRecording = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setRecording(false);
    setTranscribing(true);
    try {
      const clip = await engine.stopRecording();
      if (!clip) return;
      const form = new FormData();
      form.append("audio", clip);
      const response = await fetch("/api/voice/transcribe", { method: "POST", body: form });
      const body = (await response.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (!response.ok) {
        setError(body?.error ?? "Couldn't transcribe that. Try again.");
        setFailed(true);
        return;
      }
      if (!body?.text) {
        setError("I didn't catch that. Tap the mic and try again.");
        return;
      }
      setTranscribing(false);
      await send(body.text, "voice");
    } catch {
      setError("Couldn't transcribe that. Try again.");
      setFailed(true);
    } finally {
      setTranscribing(false);
    }
  }, [send]);
  finishRecordingRef.current = () => void finishRecording();

  const onMic = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (recording) return void finishRecording();
    if (busy || speaking) return interrupt();
    setError(null);
    setFailed(false);
    try {
      await engine.startRecording();
      setRecording(true);
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      setError(denied ? "Microphone access is blocked. Allow it in your browser, or keep typing." : "Couldn't start the microphone.");
      setFailed(true);
    }
  }, [recording, busy, speaking, finishRecording, interrupt]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    submitText();
  }

  function submitText() {
    if (!input.trim() || busy || recording) return;
    engineRef.current?.interrupt();
    const text = input;
    setInput("");
    void send(text, "text");
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitText();
    }
  }

  function newConversation() {
    interrupt();
    setConversationId(undefined);
    setMessages([]);
    setError(null);
    setFailed(false);
  }

  const empty = messages.length === 0;
  const micLabel = recording ? "Stop and send" : busy || speaking ? "Interrupt" : "Talk to ULTRON";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={`flex flex-col items-center transition-all duration-500 ${empty ? "flex-1 justify-center gap-6 pb-10" : "gap-2 py-5"}`}>
        {voiceReady ? (
          <button type="button" onClick={() => void onMic()} aria-label={micLabel} className="rounded-full">
            <Orb state={orb} size={empty ? "lg" : "md"} showLabel levelRef={setOrbEl} />
          </button>
        ) : (
          <Orb state={orb} size={empty ? "lg" : "sm"} showLabel={empty || orb !== "idle"} />
        )}
        {empty && (
          <div className="text-center">
            <h1 className="text-xl font-medium tracking-tight md:text-2xl">How can I help?</h1>
            <p className="mt-1 text-sm text-muted">
              {voiceReady ? "Tap the orb to talk. Tap again to send." : voiceEnabled ? "This browser can't record audio. Type to talk to ULTRON." : "Type to talk to ULTRON."}
            </p>
          </div>
        )}
        {!empty && recording && <p className="text-xs text-muted">Listening. Tap the orb to send.</p>}
      </div>

      {!empty && (
        <div className="mx-auto w-full max-w-3xl flex-1 space-y-5 overflow-y-auto px-5 pb-6" aria-live="polite">
          {messages.map((msg) =>
            msg.role === "user" ? (
              <div key={msg.id} className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-surface-2 px-4 py-2.5 text-[15px] leading-relaxed">
                  {msg.voice && <span className="mr-2 text-[10px] uppercase tracking-widest text-accent" aria-label="Spoken">Voice</span>}
                  {msg.content}
                </p>
              </div>
            ) : (
              <div key={msg.id} className="flex gap-3">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                <p className="min-w-0 whitespace-pre-wrap text-[15px] leading-relaxed text-text/90">{msg.content}</p>
              </div>
            ),
          )}
          <div ref={endRef} />
        </div>
      )}

      <div className="sticky bottom-20 mx-auto w-full max-w-3xl px-4 pb-4 md:bottom-0 md:pb-6">
        {activity && <p className="mb-2 px-2 text-xs text-muted">{activity}</p>}
        {error && (
          <p role="alert" className="mb-2 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
            {error}
          </p>
        )}
        <form onSubmit={onSubmit} className="flex items-end gap-2 rounded-2xl border border-border bg-surface p-2 focus-within:border-accent/60">
          <label htmlFor="chat-input" className="sr-only">
            Message ULTRON
          </label>
          <textarea
            id="chat-input"
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            maxLength={8000}
            placeholder={recording ? "Listening…" : "Message ULTRON"}
            disabled={recording}
            className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] placeholder:text-muted focus:outline-none"
          />
          {voiceReady && (
            <button
              type="button"
              onClick={() => void onMic()}
              aria-label={micLabel}
              aria-pressed={recording}
              className={`grid size-10 place-items-center rounded-xl border transition-colors ${recording ? "border-accent bg-accent text-white" : "border-border text-muted hover:text-text"}`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" className="size-5" aria-hidden="true">
                {recording ? <rect x="7" y="7" width="10" height="10" rx="2" /> : <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>}
              </svg>
            </button>
          )}
          {busy || speaking ? (
            <button type="button" onClick={interrupt} className="rounded-xl border border-border px-4 py-2 text-sm text-muted hover:text-text">
              Stop
            </button>
          ) : (
            <button type="submit" disabled={!input.trim() || recording} className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-opacity disabled:opacity-30">
              Send
            </button>
          )}
        </form>
        {!empty && (
          <button type="button" onClick={newConversation} className="mt-2 px-2 text-xs text-muted hover:text-text">
            New conversation
          </button>
        )}
      </div>
    </div>
  );
}

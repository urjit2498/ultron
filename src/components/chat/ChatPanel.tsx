"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Orb, type OrbState } from "@/components/orb/Orb";
import { readEvents } from "@/lib/chat-events";

export type ChatMessageView = { id: string; role: "user" | "assistant"; content: string };

type Props = {
  initialConversationId?: string;
  initialMessages?: ChatMessageView[];
};

let localIds = 0;
const nextId = () => `local-${++localIds}`;

export function ChatPanel({ initialConversationId, initialMessages = [] }: Props) {
  const [conversationId, setConversationId] = useState(initialConversationId);
  const [messages, setMessages] = useState<ChatMessageView[]>(initialMessages);
  const [input, setInput] = useState("");
  const [orb, setOrb] = useState<OrbState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const busy = orb === "thinking";

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;

    setInput("");
    setError(null);
    setActivity(null);
    setOrb("thinking");
    const assistantId = nextId();
    setMessages((m) => [...m, { id: nextId(), role: "user", content: message }, { id: assistantId, role: "assistant", content: "" }]);

    const controller = new AbortController();
    abortRef.current = controller;
    let failed = false;

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, message }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        failed = true;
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
            break;
          case "tool":
            setActivity(event.status === "ran" ? (event.description ?? `Used ${event.name}`) : `Couldn't use ${event.name}`);
            break;
          case "error":
            failed = true;
            setError(event.message);
            break;
          case "done":
            break;
        }
      }
    } catch (err) {
      failed = !controller.signal.aborted;
      if (failed) setError("Connection lost. Try again.");
      else console.debug("chat request aborted", err);
    } finally {
      abortRef.current = null;
      setActivity(null);
      setMessages((m) => m.filter((msg) => !(msg.id === assistantId && msg.content === "")));
      setOrb(failed ? "error" : "idle");
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input);
    }
  }

  function newConversation() {
    abortRef.current?.abort();
    setConversationId(undefined);
    setMessages([]);
    setError(null);
    setOrb("idle");
  }

  const empty = messages.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={`flex flex-col items-center transition-all duration-500 ${empty ? "flex-1 justify-center gap-6 pb-10" : "gap-2 py-5"}`}>
        <Orb state={orb} size={empty ? "lg" : "sm"} showLabel={empty || orb !== "idle"} />
        {empty && (
          <div className="text-center">
            <h1 className="text-xl font-medium tracking-tight md:text-2xl">How can I help?</h1>
            <p className="mt-1 text-sm text-muted">Type to talk to ULTRON. Voice arrives in M2.</p>
          </div>
        )}
      </div>

      {!empty && (
        <div className="mx-auto w-full max-w-3xl flex-1 space-y-5 overflow-y-auto px-5 pb-6" aria-live="polite">
          {messages.map((msg) =>
            msg.role === "user" ? (
              <div key={msg.id} className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-surface-2 px-4 py-2.5 text-[15px] leading-relaxed">{msg.content}</p>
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
            placeholder="Message ULTRON"
            className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] placeholder:text-muted focus:outline-none"
          />
          {busy ? (
            <button type="button" onClick={() => abortRef.current?.abort()} className="rounded-xl border border-border px-4 py-2 text-sm text-muted hover:text-text">
              Stop
            </button>
          ) : (
            <button type="submit" disabled={!input.trim()} className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-opacity disabled:opacity-30">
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

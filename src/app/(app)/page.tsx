import { z } from "zod";
import { AssistantView, type TranscriptEntry } from "@/components/assistant/AssistantView";
import { loadConversation } from "@/server/brain/store";
import { loadAgenda } from "@/server/integrations/google-calendar/agenda";
import { getVoice } from "@/server/voice";

export const metadata = { title: "ULTRON" };

export default async function HomePage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const requested = z.uuid().safeParse((await searchParams).c);
  let conversation: { id: string; transcript: TranscriptEntry[] } | null = null;
  let loadError = false;
  try {
    // Home opens fresh unless a specific conversation was asked for (e.g. from Calls).
    const loaded = requested.success ? await loadConversation(requested.data) : null;
    conversation = loaded && {
      id: loaded.id,
      transcript: loaded.messages.map(({ id, role, content, inputMode }) => ({ id, role, content, voice: role === "user" && inputMode === "voice" })),
    };
  } catch {
    loadError = true;
  }

  // Today strip: a few seconds at most, never blocks the page on Google.
  const agenda = await Promise.race([loadAgenda(1), new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
  const today =
    agenda?.status === "connected"
      ? { count: agenda.events.length, next: agenda.next }
      : agenda?.status === "reconnect_needed"
        ? "reconnect"
        : null;

  let voiceEnabled = false;
  try {
    voiceEnabled = !("missing" in getVoice());
  } catch {
    // Invalid environment: the first request reports it.
  }

  return (
    <div className="relative flex min-h-dvh flex-col">
      {loadError && (
        <p role="alert" className="mx-4 mt-4 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          Couldn&apos;t load that conversation. Check the database in Settings.
        </p>
      )}
      {today && (
        <a href="/meetings" className="absolute left-4 top-4 z-10 max-w-[60vw] truncate rounded-full border border-border bg-surface/80 px-3.5 py-1.5 text-xs text-muted backdrop-blur hover:text-text md:left-28 md:top-6">
          {today === "reconnect"
            ? "Calendar needs reconnecting"
            : today.count === 0
              ? "Today · nothing scheduled"
              : `Today · ${today.count} ${today.count === 1 ? "event" : "events"}${today.next ? ` · next: ${today.next.title} ${today.next.start.slice(11)}` : ""}`}
        </a>
      )}
      <AssistantView key={conversation?.id ?? "new"} initialConversationId={conversation?.id} initialTranscript={conversation?.transcript} voiceEnabled={voiceEnabled} />
    </div>
  );
}

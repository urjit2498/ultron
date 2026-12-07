import { z } from "zod";
import { AssistantView, type TranscriptEntry } from "@/components/assistant/AssistantView";
import { loadConversation } from "@/server/brain/store";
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

  let voiceEnabled = false;
  try {
    voiceEnabled = !("missing" in getVoice());
  } catch {
    // Invalid environment: the first request reports it.
  }

  return (
    <div className="flex min-h-dvh flex-col">
      {loadError && (
        <p role="alert" className="mx-4 mt-4 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          Couldn&apos;t load that conversation. Check the database in Settings.
        </p>
      )}
      <AssistantView key={conversation?.id ?? "new"} initialConversationId={conversation?.id} initialTranscript={conversation?.transcript} voiceEnabled={voiceEnabled} />
    </div>
  );
}

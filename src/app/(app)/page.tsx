import { z } from "zod";
import { ChatPanel, type ChatMessageView } from "@/components/chat/ChatPanel";
import { loadConversation } from "@/server/brain/store";
import { getVoice } from "@/server/voice";

export const metadata = { title: "ULTRON" };

export default async function HomePage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const requested = z.uuid().safeParse((await searchParams).c);
  let conversation: { id: string; messages: ChatMessageView[] } | null = null;
  let loadError = false;
  try {
    const loaded = await loadConversation(requested.success ? requested.data : undefined);
    conversation = loaded && { id: loaded.id, messages: loaded.messages.map(({ id, role, content, inputMode }) => ({ id, role, content, voice: role === "user" && inputMode === "voice" })) };
  } catch {
    loadError = true;
  }

  let voiceEnabled = false;
  try {
    voiceEnabled = !("missing" in getVoice());
  } catch {
    // Invalid environment: chat reports it on first use.
  }

  return (
    <div className="flex min-h-dvh flex-col">
      {loadError && (
        <p role="alert" className="mx-4 mt-4 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          Couldn&apos;t load your conversations. Check the database in Settings.
        </p>
      )}
      <ChatPanel
        key={conversation?.id ?? "new"}
        initialConversationId={conversation?.id}
        initialMessages={conversation?.messages}
        voiceEnabled={voiceEnabled}
      />
    </div>
  );
}

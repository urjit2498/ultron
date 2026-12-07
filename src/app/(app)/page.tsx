import { ChatPanel, type ChatMessageView } from "@/components/chat/ChatPanel";
import { latestConversation } from "@/server/brain/store";

export const metadata = { title: "ULTRON" };

export default async function HomePage() {
  let conversation: { id: string; messages: ChatMessageView[] } | null = null;
  let loadError = false;
  try {
    const latest = await latestConversation();
    conversation = latest && { id: latest.id, messages: latest.messages.map(({ id, role, content }) => ({ id, role, content })) };
  } catch {
    loadError = true;
  }

  return (
    <div className="flex min-h-dvh flex-col md:min-h-dvh">
      {loadError && (
        <p role="alert" className="mx-4 mt-4 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          Couldn&apos;t load your conversations. Check the database in Settings.
        </p>
      )}
      <ChatPanel initialConversationId={conversation?.id} initialMessages={conversation?.messages} />
    </div>
  );
}

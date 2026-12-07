import { z } from "zod";
import { AssistantView, type TranscriptEntry } from "@/components/assistant/AssistantView";
import { BriefingButton, QuickCommandsPanel, WeatherChip } from "@/components/dashboard/client-panels";
import { loadConversation } from "@/server/brain/store";
import { loadDashboard } from "@/server/dashboard/load";
import { getVoice } from "@/server/voice";
import { FeedPanel, MemoryPanel, SkillsPanel, StatusPanel, TodayPanel } from "./_dashboard/panels";

export const metadata = { title: "ULTRON" };

/**
 * The command center. Desktop (≥1280px): the orb spans the whole screen behind two glass columns,
 * agenda and quick commands on the left, feed, memory and systems on the right, so it is never cut off. Tablet: orb plus one column of panels. Phone: the
 * full-screen orb, with the panels as swipeable cards below it.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<{ c?: string; say?: string }> }) {
  const params = await searchParams;
  const requested = z.uuid().safeParse(params.c);
  // Pre-filled text from the Skills page "Run" button; the owner still taps Ask.
  const say = typeof params.say === "string" ? params.say.slice(0, 120) : undefined;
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

  const data = await loadDashboard();
  // Panels are rendered per layout; only one copy is visible at a time (the others are display:none).
  const left = (k: string) => (
    <>
      <TodayPanel id={`today-${k}`} agenda={data.agenda} />
      <QuickCommandsPanel id={`commands-${k}`} />
      <SkillsPanel id={`skills-${k}`} skills={data.skills} />
    </>
  );
  const right = (k: string) => (
    <>
      <FeedPanel id={`feed-${k}`} feed={data.feed} waiting={data.waiting} />
      <MemoryPanel id={`memory-${k}`} memory={data.memory} />
      <StatusPanel id={`status-${k}`} statuses={data.statuses} usage={data.usage} />
    </>
  );

  return (
    <div className="command-center relative flex min-h-dvh flex-col md:grid md:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[20rem_minmax(0,1fr)_22rem] xl:gap-2">
      <aside aria-label="Today and quick commands" className="hidden flex-col gap-3 overflow-y-auto py-5 pl-5 xl:relative xl:z-10 xl:col-start-1 xl:row-start-1 xl:flex xl:max-h-[calc(100dvh-6rem)] xl:self-start">
        {left("xl")}
      </aside>

      <div className="relative flex min-h-dvh min-w-0 flex-col md:sticky md:top-0 md:h-dvh xl:col-span-3 xl:col-start-1 xl:row-start-1">
        {loadError && (
          <p role="alert" className="mx-4 mt-4 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
            Couldn&apos;t load that conversation. Check the database in Settings.
          </p>
        )}
        <AssistantView
          key={conversation?.id ?? "new"}
          initialConversationId={conversation?.id}
          initialTranscript={conversation?.transcript}
          voiceEnabled={voiceEnabled}
          bottomLeft={<WeatherChip />}
          bottomRight={<BriefingButton />}
          initialCompose={say}
        />
      </div>

      <aside aria-label="Activity, memory and systems" className="hidden flex-col gap-3 overflow-y-auto py-5 pr-5 md:flex xl:relative xl:z-10 xl:col-start-3 xl:row-start-1 xl:max-h-[calc(100dvh-6rem)] xl:self-start">
        <div className="flex flex-col gap-3 xl:hidden">{left("md")}</div>
        {right("md")}
      </aside>

      {/* Phone: swipe through the panels under the orb. */}
      <div role="region" aria-label="Dashboard" className="flex snap-x snap-mandatory items-start gap-3 overflow-x-auto px-4 pb-28 md:hidden [&>*]:w-[85vw] [&>*]:shrink-0 [&>*]:snap-center">
        {left("sm")}
        {right("sm")}
      </div>
    </div>
  );
}

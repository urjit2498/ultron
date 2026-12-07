import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui/EmptyState";
import { voiceSessions, type VoiceSession } from "@/server/brain/store";

export const metadata = { title: "Calls · ULTRON" };

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function duration(s: VoiceSession): string {
  const minutes = Math.round((s.lastAt.getTime() - s.startedAt.getTime()) / 60000);
  return minutes < 1 ? "under a minute" : `${minutes} min`;
}

export default async function CallsPage() {
  let sessions: VoiceSession[] = [];
  let loadError = false;
  try {
    sessions = await voiceSessions();
  } catch {
    loadError = true;
  }

  return (
    <>
      <PageHeader title="Calls" subtitle="Conversations where you spoke to ULTRON" />
      {loadError ? (
        <EmptyState title="Couldn't load calls" body="The database isn't reachable. Check its status in Settings." milestone="Database unavailable" />
      ) : sessions.length === 0 ? (
        <EmptyState title="No calls yet" body="Tap the orb on Home and speak. Every conversation with spoken turns shows up here." milestone="Voice · push-to-talk" />
      ) : (
        <ul className="mx-5 mb-10 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface md:mx-10">
          {sessions.map((s) => (
            <li key={s.id}>
              <Link href={`/?c=${s.id}`} className="flex items-center justify-between gap-4 p-4 transition-colors hover:bg-surface-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{s.title ?? "Untitled"}</p>
                  <p className="text-xs text-muted">
                    {when.format(s.startedAt)} · {duration(s)}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] text-accent-bright">
                  {s.voiceTurns} spoken {s.voiceTurns === 1 ? "turn" : "turns"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

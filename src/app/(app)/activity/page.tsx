import { EmptyState, PageHeader } from "@/components/ui/EmptyState";
import type { ActivityItem } from "@/server/dashboard/activity";
import { loadActivity } from "@/server/dashboard/load";

export const metadata = { title: "Activity · ULTRON" };

const TONE: Record<ActivityItem["tone"], string> = { done: "bg-ok", waiting: "bg-warn", problem: "bg-accent", info: "bg-muted" };

/** Everything ULTRON did recently, from the append-only audit log, in plain words. */
export default async function ActivityPage() {
  let items: ActivityItem[] | null = null;
  try {
    items = await loadActivity(60);
  } catch {
    items = null;
  }

  return (
    <>
      <PageHeader title="Activity" subtitle="What ULTRON did, newest first. Every entry comes from the audit log." />
      {!items ? (
        <EmptyState title="Couldn't load activity" body="The database isn't reachable. Check Settings." milestone="Database unavailable" />
      ) : items.length === 0 ? (
        <EmptyState title="Nothing yet" body="Ask ULTRON something and its actions appear here." milestone="Activity" />
      ) : (
        <ul className="mx-5 mb-12 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface md:mx-10">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 p-4">
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${TONE[item.tone]}`} aria-hidden="true" />
              <div className="min-w-0">
                {item.href ? (
                  <a href={item.href} className="text-sm hover:text-accent-bright">
                    {item.text}
                  </a>
                ) : (
                  <p className="text-sm">{item.text}</p>
                )}
                <p className="text-xs text-muted">{item.when}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

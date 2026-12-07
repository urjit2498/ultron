import { MemoryManager, type MemoryView } from "@/components/memory/MemoryManager";
import { EmptyState, PageHeader } from "@/components/ui/EmptyState";
import { dbMemoryStore } from "@/server/memory/store";
import { getSetting, profileSchema } from "@/server/settings/store";

export const metadata = { title: "Memory · ULTRON" };

const view = (m: Awaited<ReturnType<typeof dbMemoryStore.list>>[number]): MemoryView => ({
  id: m.id,
  content: m.content,
  category: m.category,
  status: m.status,
  source: m.source,
  pinned: m.pinned,
});

export default async function MemoryPage() {
  let data: { pending: MemoryView[]; active: MemoryView[]; profile: ReturnType<typeof profileSchema.parse> } | null = null;
  try {
    const [pending, active, profile] = await Promise.all([dbMemoryStore.list({ status: "pending" }), dbMemoryStore.list({ status: "active" }), getSetting("profile")]);
    data = { pending: pending.map(view), active: active.map(view), profile: profile ?? profileSchema.parse({}) };
  } catch {
    data = null;
  }

  return (
    <>
      <PageHeader title="Memory" subtitle="What ULTRON knows about you, under your control" />
      {data ? (
        <MemoryManager initialPending={data.pending} initialActive={data.active} initialProfile={data.profile} />
      ) : (
        <EmptyState title="Couldn't load memory" body="The database isn't reachable or hasn't been migrated. Check Settings." milestone="Database unavailable" />
      )}
    </>
  );
}

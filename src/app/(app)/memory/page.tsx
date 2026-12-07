import { EmptyState, PageHeader } from "@/components/ui/EmptyState";

export const metadata = { title: "Memory · ULTRON" };

export default function MemoryPage() {
  return (
    <>
      <PageHeader title="Memory" subtitle="What ULTRON knows about you, under your control" />
      <EmptyState title="Nothing remembered yet" body="ULTRON doesn't keep long-term memories yet. When it does, you'll review, edit and delete everything here." milestone="Arrives in M3 · Memory" />
    </>
  );
}

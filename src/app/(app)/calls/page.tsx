import { EmptyState, PageHeader } from "@/components/ui/EmptyState";

export const metadata = { title: "Calls · ULTRON" };

export default function CallsPage() {
  return (
    <>
      <PageHeader title="Calls" subtitle="Voice sessions with ULTRON" />
      <EmptyState title="No calls yet" body="Hands-free voice conversations with ULTRON will be listed here once voice is available." milestone="Arrives in M2 · Voice" />
    </>
  );
}

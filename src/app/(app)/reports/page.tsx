import { EmptyState, PageHeader } from "@/components/ui/EmptyState";

export const metadata = { title: "Reports · ULTRON" };

export default function ReportsPage() {
  return (
    <>
      <PageHeader title="Reports" subtitle="Summaries and research ULTRON prepares for you" />
      <EmptyState title="No reports yet" body="Video summaries and structured reports will be saved here so you can reopen them later." milestone="Arrives in M5 · YouTube & Reports" />
    </>
  );
}

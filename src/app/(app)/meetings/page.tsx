import { EmptyState, PageHeader } from "@/components/ui/EmptyState";

export const metadata = { title: "Meetings · ULTRON" };

export default function MeetingsPage() {
  return (
    <>
      <PageHeader title="Meetings" subtitle="Your schedule and meeting briefings" />
      <EmptyState title="No calendar connected" body="Connect Google Calendar to see today's agenda, find free time and get briefings before meetings." milestone="Arrives in M4 · Calendar" />
    </>
  );
}

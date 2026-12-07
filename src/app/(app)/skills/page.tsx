import { SkillsManager, type SkillView, type ToolOption } from "@/components/skills/SkillsManager";
import { EmptyState, PageHeader } from "@/components/ui/EmptyState";
import { getMemoryService } from "@/server/memory";
import { getModelProvider } from "@/server/providers";
import { dbSkillStore } from "@/server/skills/store";
import { createToolRegistry } from "@/server/tools";

export const metadata = { title: "Skills · ULTRON" };

// Plain-language names for the tool picker.
const LABELS: Record<string, string> = {
  get_current_datetime: "Current time",
  get_current_location: "Your location",
  get_travel_info: "Routes and travel time",
  web_search: "Web search",
  remember: "Save a memory",
  recall_memories: "Search memory",
  calendar_list_events: "Read calendar",
  calendar_find_free_time: "Find free time",
  calendar_create_event: "Add calendar event",
  calendar_move_event: "Move calendar event",
  youtube_search: "Search YouTube",
  youtube_summarize: "Summarise a video",
  youtube_save: "Save a video",
  youtube_list_saved: "List saved videos",
  create_briefing: "Morning or end-of-day briefing",
};

export default async function SkillsPage() {
  let skills: SkillView[] | null = null;
  try {
    skills = (await dbSkillStore.list()).map((s) => ({ ...s, lastRunAt: s.lastRunAt?.toISOString() ?? null }));
  } catch {
    skills = null;
  }

  let tools: ToolOption[] = [];
  try {
    const registry = createToolRegistry(getModelProvider(), getMemoryService(getModelProvider()));
    tools = registry
      .names()
      .map((name) => registry.get(name)!)
      .map((t) => ({ name: t.name, label: LABELS[t.name] ?? t.name, risk: t.risk }));
  } catch {
    tools = [];
  }

  return (
    <>
      <PageHeader title="Skills" subtitle="Routines ULTRON runs on a phrase" />
      {skills ? (
        <SkillsManager initial={skills} tools={tools} />
      ) : (
        <EmptyState title="Couldn't load skills" body="The database isn't reachable or hasn't been migrated. Check Settings." milestone="Database unavailable" />
      )}
    </>
  );
}

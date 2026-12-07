import { getGeoProvider } from "@/server/geo";
import { getCalendarAccess } from "@/server/integrations/google-calendar";
import { createYouTubeClient } from "@/server/integrations/youtube/client";
import { dbReportStore, dbVideoStore, getBriefingService } from "@/server/reports";
import type { MemoryService } from "@/server/memory/service";
import type { ModelProvider } from "@/server/providers/types";
import { createEventTool, findFreeTimeTool, listEventsTool, moveEventTool } from "./builtin/calendar";
import { currentDateTimeTool } from "./builtin/current-datetime";
import { currentLocationTool, travelTool } from "./builtin/location";
import { recallTool, rememberTool } from "./builtin/memory";
import { webSearchTool } from "./builtin/web-search";
import { briefingTool, listSavedVideosTool, saveVideoTool, summarizeVideoTool, youtubeSearchTool } from "./builtin/youtube";
import { ToolRegistry } from "./registry";

export function createToolRegistry(provider: ModelProvider, memory?: MemoryService): ToolRegistry {
  const geo = getGeoProvider();
  const registry = new ToolRegistry()
    .register(currentDateTimeTool())
    .register(currentLocationTool(geo))
    .register(travelTool(geo))
    .register(webSearchTool(provider));
  if (memory) registry.register(rememberTool(memory)).register(recallTool(memory));
  const calendar = getCalendarAccess();
  registry
    .register(listEventsTool(calendar))
    .register(findFreeTimeTool(calendar))
    .register(createEventTool(calendar, calendar.requireWrite))
    .register(moveEventTool(calendar, calendar.requireWrite));
  const youtube = process.env.YOUTUBE_API_KEY ? createYouTubeClient(process.env.YOUTUBE_API_KEY) : null;
  registry
    .register(youtubeSearchTool(youtube))
    .register(summarizeVideoTool(provider, youtube, dbReportStore))
    .register(saveVideoTool(youtube, dbVideoStore))
    .register(listSavedVideosTool(dbVideoStore))
    .register(briefingTool(getBriefingService(provider)));
  return registry;
}

export { ToolRegistry } from "./registry";
export type { RiskLevel, Tool, ToolContext, ToolDecision } from "./registry";

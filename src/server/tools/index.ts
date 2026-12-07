import { getGeoProvider } from "@/server/geo";
import type { MemoryService } from "@/server/memory/service";
import type { ModelProvider } from "@/server/providers/types";
import { currentDateTimeTool } from "./builtin/current-datetime";
import { currentLocationTool, travelTool } from "./builtin/location";
import { recallTool, rememberTool } from "./builtin/memory";
import { webSearchTool } from "./builtin/web-search";
import { ToolRegistry } from "./registry";

export function createToolRegistry(provider: ModelProvider, memory?: MemoryService): ToolRegistry {
  const geo = getGeoProvider();
  const registry = new ToolRegistry()
    .register(currentDateTimeTool())
    .register(currentLocationTool(geo))
    .register(travelTool(geo))
    .register(webSearchTool(provider));
  if (memory) registry.register(rememberTool(memory)).register(recallTool(memory));
  return registry;
}

export { ToolRegistry } from "./registry";
export type { RiskLevel, Tool, ToolContext, ToolDecision } from "./registry";

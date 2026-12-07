import { getGeoProvider } from "@/server/geo";
import type { ModelProvider } from "@/server/providers/types";
import { currentDateTimeTool } from "./builtin/current-datetime";
import { currentLocationTool, travelTool } from "./builtin/location";
import { webSearchTool } from "./builtin/web-search";
import { ToolRegistry } from "./registry";

export function createToolRegistry(provider: ModelProvider): ToolRegistry {
  const geo = getGeoProvider();
  return new ToolRegistry()
    .register(currentDateTimeTool())
    .register(currentLocationTool(geo))
    .register(travelTool(geo))
    .register(webSearchTool(provider));
}

export { ToolRegistry } from "./registry";
export type { RiskLevel, Tool, ToolContext, ToolDecision } from "./registry";

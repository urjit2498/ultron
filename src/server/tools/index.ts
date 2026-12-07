import { currentDateTimeTool } from "./builtin/current-datetime";
import { ToolRegistry } from "./registry";

export function createToolRegistry(): ToolRegistry {
  return new ToolRegistry().register(currentDateTimeTool());
}

export { ToolRegistry } from "./registry";
export type { RiskLevel, Tool, ToolDecision } from "./registry";

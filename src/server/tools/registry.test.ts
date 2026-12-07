import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { currentDateTimeTool } from "./builtin/current-datetime";
import { ToolRegistry, type RiskLevel, type Tool } from "./registry";

function fakeTool(name: string, risk: RiskLevel, extra: Partial<Tool<{ title: string }>> = {}): Tool<{ title: string }> {
  return {
    name,
    description: `${name} tool`,
    risk,
    parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
    schema: z.object({ title: z.string().min(1) }),
    describe: ({ title }) => `${name}: ${title}`,
    run: vi.fn(async () => "ran"),
    ...extra,
  };
}

describe("ToolRegistry", () => {
  const registry = new ToolRegistry()
    .register(fakeTool("read_thing", "read"))
    .register(fakeTool("create_event", "write"))
    .register(fakeTool("delete_event", "sensitive"))
    .register(fakeTool("send_email", "sensitive", { blocked: true }));

  it("offers only tools within the requested risk level, never blocked ones", () => {
    expect(registry.definitions({ maxRisk: "read" }).map((t) => t.name)).toEqual(["read_thing"]);
    expect(registry.definitions({ maxRisk: "sensitive" }).map((t) => t.name)).toEqual(["read_thing", "create_event", "delete_event"]);
  });

  it("runs read tools automatically", () => {
    expect(registry.decide("read_thing", { title: "x" })).toMatchObject({ kind: "run", description: "read_thing: x" });
  });

  it("requires approval for write and sensitive tools, describing exactly what will happen", () => {
    expect(registry.decide("create_event", { title: "Lunch" })).toMatchObject({ kind: "needs-approval", description: "create_event: Lunch" });
    expect(registry.decide("delete_event", { title: "Lunch" })).toMatchObject({ kind: "needs-approval" });
  });

  it("never runs anything while deciding", () => {
    const tool = fakeTool("probe", "write");
    new ToolRegistry().register(tool).decide("probe", { title: "x" });
    expect(tool.run).not.toHaveBeenCalled();
  });

  it("rejects blocked, unknown and invalid calls", () => {
    expect(registry.decide("send_email", { title: "x" })).toMatchObject({ kind: "rejected" });
    expect(registry.decide("nope", {})).toMatchObject({ kind: "rejected", reason: 'Unknown tool "nope"' });
    expect(registry.decide("read_thing", { title: "" })).toMatchObject({ kind: "rejected" });
    expect(registry.decide("read_thing", "not an object")).toMatchObject({ kind: "rejected" });
  });

  it("refuses duplicate registrations", () => {
    expect(() => new ToolRegistry().register(fakeTool("a", "read")).register(fakeTool("a", "read"))).toThrow(/already registered/);
  });
});

describe("get_current_datetime", () => {
  const fixed = new Date("2026-12-07T08:00:00Z");
  const tool = currentDateTimeTool(() => fixed);

  it("is a read tool", () => {
    expect(tool.risk).toBe("read");
  });

  it("returns UTC by default and local time for a valid zone", async () => {
    expect(await tool.run({}, {})).toMatchObject({ iso: "2026-12-07T08:00:00.000Z", timeZone: "UTC" });
    const local = (await tool.run({ timeZone: "Asia/Kolkata" }, {})) as { local: string };
    expect(local.local).toContain("13:30");
  });

  it("rejects unknown time zones through the registry", () => {
    const registry = new ToolRegistry().register(tool);
    expect(registry.decide("get_current_datetime", { timeZone: "Mars/Olympus" })).toMatchObject({ kind: "rejected" });
  });
});

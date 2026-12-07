import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { parseDecision } from "@/lib/decision";
import type { AuditEntry } from "@/server/audit/log";
import { ToolRegistry, type Tool } from "@/server/tools/registry";
import { APPROVAL_TTL_MS, createApprovalService, type Approval, type ApprovalStore } from "./service";

function memoryStore(): ApprovalStore & { rows: (Approval & { result?: unknown })[] } {
  const rows: (Approval & { result?: unknown })[] = [];
  let n = 0;
  return {
    rows,
    async insert(a) {
      const row = { ...a, id: `a${++n}`, status: "pending" as const, createdAt: new Date() };
      rows.push(row);
      return row;
    },
    async get(id) {
      return rows.find((r) => r.id === id) ?? null;
    },
    async claim(id, to) {
      const row = rows.find((r) => r.id === id && r.status === "pending");
      if (!row) return null;
      row.status = to;
      return row;
    },
    async finish(id, status, result) {
      const row = rows.find((r) => r.id === id)!;
      row.status = status;
      row.result = result;
    },
    async latestPending() {
      return rows.filter((r) => r.status === "pending").at(-1) ?? null;
    },
  };
}

function writeTool(run: (args: { title: string }) => Promise<unknown> = vi.fn(async (args: { title: string }) => ({ created: args.title }))): Tool<{ title: string }> {
  return {
    name: "calendar_create_event",
    description: "creates",
    risk: "write",
    parameters: { type: "object", properties: {} },
    schema: z.object({ title: z.string().min(1) }),
    describe: ({ title }) => `Add "${title}"`,
    run,
    confirm: (_r, { title }) => `Done. "${title}" is on your calendar.`,
  };
}

function setup(now = new Date("2026-12-07T10:00:00Z")) {
  const store = memoryStore();
  const audits: AuditEntry[] = [];
  let clock = now;
  const service = createApprovalService({ store, audit: async (e) => void audits.push(e), now: () => clock });
  const run = vi.fn(async (args: { title: string }) => ({ created: args.title }));
  const registry = new ToolRegistry().register(writeTool(run));
  return { store, audits, service, registry, run, advance: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}

describe("approvals", () => {
  it("runs exactly the stored arguments once, then refuses a replay", async () => {
    const { service, registry, run, store } = setup();
    const a = await service.request({ tool: "calendar_create_event", args: { title: "Lunch" }, description: 'Add "Lunch"' });
    expect(await service.decide(a.id, "approve", registry)).toMatchObject({ status: "executed", message: 'Done. "Lunch" is on your calendar.' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ title: "Lunch" }, expect.any(Object));
    expect(store.rows[0]!.status).toBe("executed");
    expect(await service.decide(a.id, "approve", registry)).toMatchObject({ status: "not_found" });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does nothing on reject", async () => {
    const { service, registry, run, audits } = setup();
    const a = await service.request({ tool: "calendar_create_event", args: { title: "Lunch" }, description: "x" });
    expect(await service.decide(a.id, "reject", registry)).toMatchObject({ status: "rejected" });
    expect(run).not.toHaveBeenCalled();
    expect(audits.map((x) => x.action)).toEqual(["approval.request", "approval.reject"]);
  });

  it("expires after the time limit", async () => {
    const { service, registry, run, advance } = setup();
    const a = await service.request({ tool: "calendar_create_event", args: { title: "Lunch" }, description: "x" });
    advance(APPROVAL_TTL_MS + 1000);
    expect(await service.decide(a.id, "approve", registry)).toMatchObject({ status: "expired" });
    expect(run).not.toHaveBeenCalled();
  });

  it("fails safely when stored arguments no longer validate or the tool is gone", async () => {
    const { service, registry, run } = setup();
    const bad = await service.request({ tool: "calendar_create_event", args: { title: "" }, description: "x" });
    expect(await service.decide(bad.id, "approve", registry)).toMatchObject({ status: "failed" });
    const gone = await service.request({ tool: "deleted_tool", args: {}, description: "x" });
    expect(await service.decide(gone.id, "approve", registry)).toMatchObject({ status: "failed" });
    expect(run).not.toHaveBeenCalled();
  });

  it("reports a tool-level error as failed, not done", async () => {
    const { service, store } = setup();
    const registry = new ToolRegistry().register(writeTool(vi.fn(async () => ({ error: "calendar_write_permission_needed", hint: "Allow changes" }))));
    const a = await service.request({ tool: "calendar_create_event", args: { title: "Lunch" }, description: "x" });
    expect((await service.decide(a.id, "approve", registry)).status).toBe("failed");
    expect(store.rows[0]!.status).toBe("failed");
  });
});

describe("parseDecision", () => {
  it.each([
    ["Yes", "approve"],
    ["yeah go ahead", "approve"],
    ["Haan", "approve"],
    ["theek hai, kar do", "approve"],
    ["हाँ", "approve"],
    ["No", "reject"],
    ["cancel that", "reject"],
    ["nahi", "reject"],
  ] as const)("%s → %s", (input, expected) => {
    expect(parseDecision(input)).toBe(expected);
  });

  it("ignores anything that isn't a short yes or no", () => {
    expect(parseDecision("what's the weather like tomorrow in Ahmedabad")).toBeNull();
    expect(parseDecision("maybe later")).toBeNull();
    expect(parseDecision("")).toBeNull();
  });
});

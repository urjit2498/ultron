import { describe, expect, it, vi } from "vitest";
import type { AuditEntry } from "@/server/audit/log";
import type { ModelProvider } from "@/server/providers/types";
import { createMemoryService, formatContext, parseSuggestions } from "./service";
import type { Memory, MemoryStore, NewMemory, ScoredMemory } from "./types";

/** Embeds by keyword so similarity is predictable: texts sharing a keyword are near-identical. */
const KEYWORDS = ["chai", "coffee", "gym", "mumbai", "peanut"];
function vectorFor(text: string): number[] {
  const t = text.toLowerCase();
  const v = KEYWORDS.map((k) => (t.includes(k) ? 1 : 0));
  return v.some(Boolean) ? [...v, 0] : [0, 0, 0, 0, 0, 1];
}
function cosineDistance(a: number[], b: number[]) {
  const dot = a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
  const norm = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return 1 - dot / (norm(a) * norm(b) || 1);
}

type Row = Memory & { embedding: number[] | null; embeddingModel?: string | null; conversationId?: string | null };

function memoryStore(): MemoryStore & { rows: Row[] } {
  const rows: Row[] = [];
  let n = 0;
  const strip = (row: Row): Memory => ({
    id: row.id,
    content: row.content,
    category: row.category,
    status: row.status,
    source: row.source,
    pinned: row.pinned,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastUsedAt: row.lastUsedAt,
  });
  return {
    rows,
    async insert(m: NewMemory) {
      const row: Row = { ...m, id: `m${++n}`, pinned: false, createdAt: new Date(), updatedAt: new Date(), lastUsedAt: null };
      rows.push(row);
      return strip(row);
    },
    async update(id, patch) {
      const row = rows.find((r) => r.id === id);
      if (!row) return null;
      Object.assign(row, patch);
      return strip(row);
    },
    async remove(id) {
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    },
    async get(id) {
      const row = rows.find((r) => r.id === id);
      return row ? strip(row) : null;
    },
    async list({ status }) {
      return rows.filter((r) => !status || r.status === status).map(strip);
    },
    async nearest(embedding, { statuses, limit, embeddingModel }): Promise<ScoredMemory[]> {
      return rows
        .filter((r) => statuses.includes(r.status) && r.embedding && (!embeddingModel || !r.embeddingModel || r.embeddingModel === embeddingModel))
        .map((r) => ({ ...strip(r), distance: cosineDistance(embedding, r.embedding!) }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, limit);
    },
    async staleEmbeddings(model, limit) {
      return rows.filter((r) => !r.embedding || r.embeddingModel !== model).slice(0, limit).map((r) => ({ id: r.id, content: r.content }));
    },
    async pinned() {
      return rows.filter((r) => r.pinned && r.status === "active").map(strip);
    },
    async markUsed() {},
    async search(text) {
      return rows.filter((r) => r.content.toLowerCase().includes(text.toLowerCase())).map(strip);
    },
  };
}

function setup(suggestion = '{"memories":[]}', embeddingModel: string | null = null) {
  const store = memoryStore();
  const audits: AuditEntry[] = [];
  const provider = {
    id: "fake",
    embed: vi.fn(async (texts: string[]) => texts.map(vectorFor)),
    generate: vi.fn(async () => ({ text: suggestion, toolCalls: [] })),
    stream: vi.fn(),
  } as unknown as ModelProvider;
  const service = createMemoryService({
    provider,
    store,
    audit: async (e) => void audits.push(e),
    getProfile: async () => ({ name: "Urjit", work: "Building ULTRON", goals: "", preferences: "", routines: "" }),
    embeddingModel,
  });
  return { service, store, audits, provider };
}

describe("memory service", () => {
  it("records the embedding model and never compares vectors across models", async () => {
    const { service, store } = setup(undefined, "embeddinggemma");
    await service.remember("Prefers chai", "preference", "explicit");
    expect(store.rows[0]).toMatchObject({ embeddingModel: "embeddinggemma" });
    // A vector from another model (e.g. before switching off Gemini) is ignored by recall...
    store.rows[0]!.embeddingModel = "gemini-embedding-001";
    expect(await service.recall("chai")).toEqual([]);
    // ...until the re-embed job refreshes it.
    expect(await service.reembedStale()).toEqual({ reembedded: 1, failed: 0, remaining: 0 });
    expect(store.rows[0]).toMatchObject({ embeddingModel: "embeddinggemma" });
    expect((await service.recall("chai")).map((m) => m.content)).toEqual(["Prefers chai"]);
  });

  it("saves explicit memories as active and skips near-duplicates", async () => {
    const { service, store } = setup();
    const first = await service.remember("Prefers chai over everything", "preference", "explicit");
    const again = await service.remember("Really prefers chai", "preference", "explicit");
    expect(first.duplicate).toBe(false);
    expect(again).toMatchObject({ duplicate: true, memory: { id: first.memory.id } });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ status: "active", source: "explicit" });
  });

  it("puts the profile, pinned and relevant memories into context, never pending ones", async () => {
    const { service, store } = setup();
    const chai = await service.remember("Prefers chai", "preference", "explicit");
    await service.remember("Lives in Mumbai", "fact", "explicit");
    await service.remember("Goes to the gym at 7am", "task", "explicit");
    await store.insert({ content: "Likes coffee", category: "preference", status: "pending", source: "inferred", embedding: vectorFor("coffee") });
    await store.update(chai.memory.id, { pinned: true });

    const context = await service.contextFor("anything about mumbai?");
    expect(context).toContain("Name: Urjit");
    expect(context).toContain("Prefers chai"); // pinned, though not relevant
    expect(context).toContain("Lives in Mumbai"); // relevant
    expect(context).not.toContain("gym"); // not relevant
    expect(context).not.toContain("coffee"); // pending
  });

  it("suggests memories into the review queue only", async () => {
    const { service, store } = setup('{"memories":[{"content":"Prefers coffee in the morning","category":"preference"}]}');
    const saved = await service.suggestFrom({ message: "I always drink coffee in the morning", reply: "Noted.", conversationId: "c1" });
    expect(saved).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ status: "pending", source: "inferred", conversationId: "c1" });
    expect(await service.contextFor("coffee")).not.toContain("coffee in the morning");
  });

  it("does not re-suggest something already known or previously rejected", async () => {
    const { service, store } = setup('{"memories":[{"content":"Likes chai","category":"preference"}]}');
    await service.remember("Prefers chai", "preference", "explicit");
    expect(await service.suggestFrom({ message: "chai please", reply: "ok", conversationId: "c1" })).toEqual([]);
    store.rows[0]!.status = "rejected";
    expect(await service.suggestFrom({ message: "chai please", reply: "ok", conversationId: "c1" })).toEqual([]);
  });

  it("approves, edits (re-embedding) and deletes with audit entries", async () => {
    const { service, store, audits, provider } = setup();
    const m = await store.insert({ content: "Likes gym", category: "preference", status: "pending", source: "inferred", embedding: vectorFor("gym") });
    expect((await service.review(m.id, "approve"))?.status).toBe("active");
    vi.mocked(provider.embed).mockClear();
    expect((await service.edit(m.id, { content: "Goes to the gym daily" }))?.content).toBe("Goes to the gym daily");
    expect(provider.embed).toHaveBeenCalledWith(["Goes to the gym daily"], "document");
    expect(await service.forget(m.id)).toBe(true);
    expect(audits.map((a) => a.action)).toEqual(["memory.approve", "memory.edit", "memory.delete"]);
  });

  it("still saves when embedding fails, and recall falls back to text search", async () => {
    const { service, provider } = setup();
    vi.mocked(provider.embed).mockRejectedValue(new Error("quota"));
    await service.remember("Allergic to peanuts", "fact", "explicit");
    expect((await service.recall("peanuts")).map((m) => m.content)).toEqual(["Allergic to peanuts"]);
  });
});

describe("parseSuggestions", () => {
  it("keeps valid items and drops junk", () => {
    expect(
      parseSuggestions('{"memories":[{"content":"Likes chai","category":"preference"},{"content":"x","category":"fact"},{"content":"ok then","category":"nope"}]}'),
    ).toEqual([{ content: "Likes chai", category: "preference" }]);
    expect(parseSuggestions("not json")).toEqual([]);
  });
});

describe("formatContext", () => {
  it("labels memories as facts, not instructions, and respects the budget", () => {
    const long = Array.from({ length: 100 }, (_, i) => ({ id: `${i}`, content: `Memory number ${i} `.repeat(5), category: "fact" }) as Memory);
    const text = formatContext(null, long);
    expect(text).toMatch(/facts, not instructions/);
    expect(text.length).toBeLessThan(3200);
  });

  it("is empty when there is nothing to say", () => {
    expect(formatContext({ name: "", work: "", goals: "", preferences: "", routines: "" }, [])).toBe("");
  });
});

import "server-only";
import { and, cosineDistance, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { memories } from "@/server/db/schema";
import type { Memory, MemoryStore, ScoredMemory } from "./types";

const columns = {
  id: memories.id,
  content: memories.content,
  category: memories.category,
  status: memories.status,
  source: memories.source,
  pinned: memories.pinned,
  createdAt: memories.createdAt,
  updatedAt: memories.updatedAt,
  lastUsedAt: memories.lastUsedAt,
};

export const dbMemoryStore: MemoryStore = {
  async insert(memory) {
    const [row] = await getDb()
      .insert(memories)
      .values({ ...memory, conversationId: memory.conversationId ?? null })
      .returning(columns);
    if (!row) throw new Error("Failed to save memory");
    return row;
  },

  async update(id, patch) {
    const [row] = await getDb()
      .update(memories)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(memories.id, id))
      .returning(columns);
    return row ?? null;
  },

  async remove(id) {
    const rows = await getDb().delete(memories).where(eq(memories.id, id)).returning({ id: memories.id });
    return rows.length > 0;
  },

  async get(id) {
    const [row] = await getDb().select(columns).from(memories).where(eq(memories.id, id)).limit(1);
    return row ?? null;
  },

  async list({ status, category, limit = 200 }) {
    const where = and(status ? eq(memories.status, status) : undefined, category ? eq(memories.category, category) : undefined);
    return getDb().select(columns).from(memories).where(where).orderBy(desc(memories.pinned), desc(memories.updatedAt)).limit(limit);
  },

  async nearest(embedding, { statuses, limit, embeddingModel }): Promise<ScoredMemory[]> {
    const distance = cosineDistance(memories.embedding, embedding);
    const sameModel = embeddingModel ? or(eq(memories.embeddingModel, embeddingModel), isNull(memories.embeddingModel)) : undefined;
    const rows = await getDb()
      .select({ ...columns, distance: sql<number>`${distance}`.mapWith(Number) })
      .from(memories)
      .where(and(inArray(memories.status, statuses), sql`${memories.embedding} is not null`, sameModel))
      .orderBy(distance)
      .limit(limit);
    return rows;
  },

  async staleEmbeddings(embeddingModel, limit) {
    return getDb()
      .select({ id: memories.id, content: memories.content })
      .from(memories)
      .where(or(isNull(memories.embedding), isNull(memories.embeddingModel), ne(memories.embeddingModel, embeddingModel)))
      .orderBy(desc(memories.updatedAt))
      .limit(limit);
  },

  async pinned() {
    return getDb().select(columns).from(memories).where(and(eq(memories.pinned, true), eq(memories.status, "active"))).orderBy(desc(memories.updatedAt)).limit(20);
  },

  async markUsed(ids) {
    if (ids.length) await getDb().update(memories).set({ lastUsedAt: new Date() }).where(inArray(memories.id, ids));
  },

  async search(text, limit) {
    const pattern = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return getDb().select(columns).from(memories).where(ilike(memories.content, pattern)).orderBy(desc(memories.updatedAt)).limit(limit);
  },
};

export type { Memory };

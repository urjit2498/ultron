import "server-only";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { conversations, messages } from "@/server/db/schema";

export type InputMode = "text" | "voice";
export type StoredMessage = { id: string; role: "user" | "assistant"; content: string; createdAt: Date };

export interface ConversationStore {
  createConversation(title: string): Promise<string>;
  conversationExists(id: string): Promise<boolean>;
  appendMessage(conversationId: string, role: StoredMessage["role"], content: string, inputMode: InputMode): Promise<void>;
  /** Most recent messages, returned oldest first. */
  recentMessages(conversationId: string, limit: number): Promise<StoredMessage[]>;
}

export const dbConversationStore: ConversationStore = {
  async createConversation(title) {
    const [row] = await getDb().insert(conversations).values({ title }).returning({ id: conversations.id });
    if (!row) throw new Error("Failed to create conversation");
    return row.id;
  },

  async conversationExists(id) {
    const rows = await getDb().select({ id: conversations.id }).from(conversations).where(eq(conversations.id, id)).limit(1);
    return rows.length > 0;
  },

  async appendMessage(conversationId, role, content, inputMode) {
    const db = getDb();
    await db.insert(messages).values({ conversationId, role, content, inputMode });
    await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversationId));
  },

  async recentMessages(conversationId, limit) {
    const rows = await getDb()
      .select({ id: messages.id, role: messages.role, content: messages.content, createdAt: messages.createdAt })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(limit);
    return rows.reverse();
  },
};

/** A conversation with its messages (the most recently active one when no id is given), for the Home screen. */
export async function loadConversation(
  id?: string,
  limit = 50,
): Promise<{ id: string; messages: (StoredMessage & { inputMode: InputMode })[] } | null> {
  const db = getDb();
  const [target] = id
    ? await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, id)).limit(1)
    : await db.select({ id: conversations.id }).from(conversations).orderBy(desc(conversations.updatedAt)).limit(1);
  if (!target) return null;
  const rows = await db
    .select({ id: messages.id, role: messages.role, content: messages.content, createdAt: messages.createdAt, inputMode: messages.inputMode })
    .from(messages)
    .where(eq(messages.conversationId, target.id))
    .orderBy(asc(messages.createdAt))
    .limit(limit);
  return { id: target.id, messages: rows };
}

export type VoiceSession = { id: string; title: string | null; startedAt: Date; lastAt: Date; voiceTurns: number };

/** Conversations that include spoken turns, newest first: the Calls history. */
export async function voiceSessions(limit = 50): Promise<VoiceSession[]> {
  const rows = await getDb()
    .select({
      id: conversations.id,
      title: conversations.title,
      startedAt: sql<Date>`min(${messages.createdAt})`.mapWith((v: string) => new Date(v)),
      lastAt: sql<Date>`max(${messages.createdAt})`.mapWith((v: string) => new Date(v)),
      voiceTurns: count(messages.id),
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(and(eq(messages.inputMode, "voice"), eq(messages.role, "user")))
    .groupBy(conversations.id, conversations.title)
    .orderBy(desc(sql`max(${messages.createdAt})`))
    .limit(limit);
  return rows;
}

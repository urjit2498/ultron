import { bigint, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const messageRole = pgEnum("message_role", ["user", "assistant"]);
export const auditActor = pgEnum("audit_actor", ["owner", "assistant", "job", "system"]);
export const auditOutcome = pgEnum("audit_outcome", ["success", "failure", "denied", "pending"]);
export const connectionStatus = pgEnum("connection_status", ["connected", "error", "revoked"]);

export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("messages_conversation_created_idx").on(t.conversationId, t.createdAt)],
);

/** Append-only. The application has no update or delete path; a trigger enforces it in the database. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: auditActor("actor").notNull(),
    action: text("action").notNull(),
    tool: text("tool"),
    summary: text("summary"),
    outcome: auditOutcome("outcome").notNull(),
  },
  (t) => [index("audit_log_at_idx").on(t.at)],
);

/** External service connections (Google Calendar from M4, others later). Tokens are stored encrypted. */
export const connections = pgTable("connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull().unique(),
  status: connectionStatus("status").notNull(),
  scopes: text("scopes").array().notNull().default([]),
  encryptedTokens: text("encrypted_tokens"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

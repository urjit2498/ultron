import { bigint, boolean, index, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, vector } from "drizzle-orm/pg-core";

export const messageRole = pgEnum("message_role", ["user", "assistant"]);
export const inputMode = pgEnum("input_mode", ["text", "voice"]);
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
    /** How the owner's turn was given; assistant replies inherit it so voice sessions can be listed. */
    inputMode: inputMode("input_mode").notNull().default("text"),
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

/** Owner preferences, one row per key (e.g. "voice.id"). Values are validated by the settings module. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Embedding width stored in the database. Changing it (or the embedding model) means re-embedding every memory. */
export const EMBEDDING_DIMENSIONS = 768;

export const memoryCategory = pgEnum("memory_category", ["preference", "fact", "project", "instruction", "work", "task", "conversation"]);
/** active: used in prompts. pending: suggested by ULTRON, waiting for review. rejected: kept briefly so it isn't re-suggested. */
export const memoryStatus = pgEnum("memory_status", ["active", "pending", "rejected"]);
export const memorySource = pgEnum("memory_source", ["explicit", "inferred", "manual"]);

export const memories = pgTable(
  "memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    content: text("content").notNull(),
    category: memoryCategory("category").notNull(),
    status: memoryStatus("status").notNull(),
    source: memorySource("source").notNull(),
    /** Pinned memories are included in every turn, regardless of relevance. */
    pinned: boolean("pinned").notNull().default(false),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    /** The model that made `embedding`. Vectors from different models can't be compared; null = made before this column existed. */
    embeddingModel: text("embedding_model"),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    index("memories_status_idx").on(t.status),
    index("memories_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "rejected", "expired", "executed", "failed"]);

/**
 * Write/sensitive tool calls waiting for, or decided by, the owner. The arguments are the validated
 * ones; on approval exactly these run — the model can't change them after asking.
 */
export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tool: text("tool").notNull(),
    args: jsonb("args").notNull(),
    description: text("description").notNull(),
    status: approvalStatus("status").notNull().default("pending"),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    result: jsonb("result"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [index("approvals_status_idx").on(t.status, t.createdAt)],
);

export const reportKind = pgEnum("report_kind", ["video_summary", "daily_brief", "end_of_day", "custom"]);

/** Written outputs the owner can reopen and have read aloud. */
export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: reportKind("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    sourceUrl: text("source_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("reports_created_idx").on(t.createdAt)],
);

/** YouTube videos the owner saved, grouped into named collections. */
export const savedVideos = pgTable(
  "saved_videos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    videoId: text("video_id").notNull(),
    title: text("title").notNull(),
    channel: text("channel"),
    collection: text("collection").notNull().default("Watch later"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("saved_videos_collection_video_idx").on(t.collection, t.videoId)],
);

/** Daily usage counters for the spend guard, keyed by the owner's local date. */
export const usageDaily = pgTable(
  "usage_daily",
  {
    day: text("day").notNull(),
    metric: text("metric").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric] })],
);

/** Owner-written reusable procedures: instructions, trigger phrases and the only tools they may use. */
export const skills = pgTable("skills", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  instructions: text("instructions").notNull(),
  triggers: text("triggers").array().notNull().default([]),
  allowedTools: text("allowed_tools").array().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Google accounts connected for calendars (separate from app sign-in). Each holds its own encrypted tokens. */
export const googleAccounts = pgTable("google_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  label: text("label").notNull(),
  status: connectionStatus("status").notNull().default("connected"),
  scopes: text("scopes").array().notNull().default([]),
  encryptedTokens: text("encrypted_tokens").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const calendarSourceKind = pgEnum("calendar_source_kind", ["google", "ics"]);

/**
 * Every calendar ULTRON reads: a Google calendar (own or shared into a connected account) or a private
 * iCal link (read-only; the URL is stored encrypted).
 */
export const calendarSources = pgTable(
  "calendar_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: calendarSourceKind("kind").notNull(),
    accountId: uuid("account_id").references(() => googleAccounts.id, { onDelete: "cascade" }),
    calendarId: text("calendar_id"),
    encryptedUrl: text("encrypted_url"),
    label: text("label").notNull(),
    color: text("color").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    canWrite: boolean("can_write").notNull().default(false),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("calendar_sources_account_calendar_idx").on(t.accountId, t.calendarId)],
);

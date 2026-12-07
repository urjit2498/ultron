export const MEMORY_CATEGORIES = ["preference", "fact", "project", "instruction", "work", "task", "conversation"] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
export type MemoryStatus = "active" | "pending" | "rejected";
export type MemorySource = "explicit" | "inferred" | "manual";

export type Memory = {
  id: string;
  content: string;
  category: MemoryCategory;
  status: MemoryStatus;
  source: MemorySource;
  pinned: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt: Date | null;
};

/** A memory with its cosine distance to a query (0 = identical, 2 = opposite). */
export type ScoredMemory = Memory & { distance: number };

export type NewMemory = {
  content: string;
  category: MemoryCategory;
  status: MemoryStatus;
  source: MemorySource;
  embedding: number[] | null;
  conversationId?: string | null;
};

export type MemoryPatch = Partial<{ content: string; category: MemoryCategory; pinned: boolean; status: MemoryStatus; embedding: number[] | null }>;

/** Persistence for memories. The database implementation lives in ./store; tests use an in-memory fake. */
export interface MemoryStore {
  insert(memory: NewMemory): Promise<Memory>;
  update(id: string, patch: MemoryPatch): Promise<Memory | null>;
  remove(id: string): Promise<boolean>;
  get(id: string): Promise<Memory | null>;
  list(filter: { status?: MemoryStatus; category?: MemoryCategory; limit?: number }): Promise<Memory[]>;
  /** Nearest memories by cosine distance among the given statuses. */
  nearest(embedding: number[], filter: { statuses: MemoryStatus[]; limit: number }): Promise<ScoredMemory[]>;
  pinned(): Promise<Memory[]>;
  markUsed(ids: string[]): Promise<void>;
  /** Case-insensitive text match, used when embeddings are unavailable. */
  search(text: string, limit: number): Promise<Memory[]>;
}

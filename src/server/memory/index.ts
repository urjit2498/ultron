import "server-only";
import { writeAudit } from "@/server/audit/log";
import type { ModelProvider } from "@/server/providers/types";
import { getSetting } from "@/server/settings/store";
import { createMemoryService, type MemoryService } from "./service";
import { dbMemoryStore } from "./store";

let service: MemoryService | undefined;

export function getMemoryService(provider: ModelProvider): MemoryService {
  service ??= createMemoryService({ provider, store: dbMemoryStore, audit: writeAudit, getProfile: () => getSetting("profile"), embeddingModel: process.env.ULTRON_EMBEDDING_MODEL?.trim() || null });
  return service;
}

export type { MemoryService } from "./service";
export { MEMORY_CATEGORIES } from "./types";
export type { Memory, MemoryCategory } from "./types";

import { z } from "zod";
import type { MemoryService } from "@/server/memory/service";
import { MEMORY_CATEGORIES } from "@/server/memory/types";
import type { Tool } from "../registry";

const rememberSchema = z.object({
  content: z.string().trim().min(3).max(300),
  category: z.enum(MEMORY_CATEGORIES),
});

/** Saves something the owner asked ULTRON to remember. Internal: it only changes ULTRON's own memory. */
export function rememberTool(service: Pick<MemoryService, "remember">): Tool<z.infer<typeof rememberSchema>> {
  return {
    name: "remember",
    description:
      "Saves a lasting fact, preference, project, instruction or task about the owner when they ask you to remember it. Write it as a short third-person statement, e.g. 'Prefers chai over coffee'.",
    risk: "internal",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "Short statement to remember" },
        category: { type: "string", enum: [...MEMORY_CATEGORIES] },
      },
      required: ["content", "category"],
    },
    schema: rememberSchema,
    describe: ({ content }) => `Remember: "${content}"`,
    async run({ content, category }, context) {
      const { memory, duplicate } = await service.remember(content, category, "explicit", context.conversationId);
      return duplicate ? { saved: false, alreadyKnown: memory.content } : { saved: true, memory: memory.content };
    },
  };
}

const recallSchema = z.object({ query: z.string().trim().min(2).max(200) });

export function recallTool(memory: Pick<MemoryService, "recall">): Tool<z.infer<typeof recallSchema>> {
  return {
    name: "recall_memories",
    description: "Searches what you remember about the owner (approved memories). Use for 'what do you know about me' or questions about past context.",
    risk: "read",
    parameters: { type: "object", properties: { query: { type: "string", description: "What to look for" } }, required: ["query"] },
    schema: recallSchema,
    describe: ({ query }) => `Search memory for "${query}"`,
    async run({ query }) {
      const found = await memory.recall(query);
      return { memories: found.map((m) => ({ content: m.content, category: m.category })) };
    },
  };
}

import { z } from "zod";
import type { ModelProvider } from "@/server/providers/types";
import type { Tool } from "../registry";

const schema = z.object({ query: z.string().trim().min(2).max(300) });

/** Current information from the web through the model provider's grounded search. */
export function webSearchTool(provider: ModelProvider): Tool<z.infer<typeof schema>> {
  return {
    name: "web_search",
    description:
      "Searches the web for current or factual information (news, weather, prices, opening hours, facts you are unsure of). Returns a short grounded answer with sources.",
    risk: "read",
    parameters: { type: "object", properties: { query: { type: "string", description: "What to look up" } }, required: ["query"] },
    schema,
    describe: ({ query }) => `Search the web for "${query}"`,
    async run({ query }) {
      if (!provider.search) return { error: "search_unavailable", hint: "The active model provider has no web search." };
      return provider.search(query);
    },
  };
}

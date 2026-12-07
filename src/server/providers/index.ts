import "server-only";
import { GoogleGenAI } from "@google/genai";
import { getEnv } from "@/server/config/env";
import { EMBEDDING_DIMENSIONS } from "@/server/db/schema";
import { getSpendGuard, meteredProvider } from "@/server/usage";
import { createGeminiProvider } from "./gemini/adapter";
import type { ModelProvider } from "./types";

let provider: ModelProvider | undefined;

/** The active provider, chosen by ULTRON_MODEL_PROVIDER. Add adapters here; nothing else changes. */
export function getModelProvider(): ModelProvider {
  if (provider) return provider;
  const env = getEnv();
  switch (env.ULTRON_MODEL_PROVIDER) {
    case "gemini":
      // Every model call is counted against the daily spend cap first.
      provider = meteredProvider(
        createGeminiProvider(new GoogleGenAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY }).models, {
          chatModel: env.ULTRON_CHAT_MODEL,
          fallbackChatModel: env.ULTRON_CHAT_FALLBACK_MODEL,
          embeddingModel: env.ULTRON_EMBEDDING_MODEL,
          embeddingDimensions: EMBEDDING_DIMENSIONS,
        }),
        getSpendGuard(),
      );
      return provider;
  }
}

export type * from "./types";

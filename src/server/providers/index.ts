import "server-only";
import { GoogleGenAI } from "@google/genai";
import { getEnv, type Env } from "@/server/config/env";
import { EMBEDDING_DIMENSIONS } from "@/server/db/schema";
import { createSearxngSearch } from "@/server/search/searxng";
import { getSpendGuard, meteredProvider } from "@/server/usage";
import { createTranscriptVideo } from "@/server/video/transcript";
import { createYtDlp } from "@/server/video/ytdlp";
import { getVoice } from "@/server/voice";
import { createGeminiProvider } from "./gemini/adapter";
import { createOpenAICompatibleProvider } from "./openai-compatible/adapter";
import type { ModelProvider } from "./types";

let provider: ModelProvider | undefined;

function geminiProvider(env: Env): ModelProvider {
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY is not set");
  return createGeminiProvider(new GoogleGenAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY }).models, {
    chatModel: env.ULTRON_CHAT_MODEL,
    fallbackChatModel: env.ULTRON_CHAT_FALLBACK_MODEL,
    embeddingModel: env.ULTRON_EMBEDDING_MODEL,
    embeddingDimensions: EMBEDDING_DIMENSIONS,
  });
}

function chatProvider(env: Env): ModelProvider {
  switch (env.ULTRON_MODEL_PROVIDER) {
    case "gemini":
      return geminiProvider(env);
    case "openai-compatible":
      return createOpenAICompatibleProvider({
        baseUrl: env.ULTRON_LLM_BASE_URL,
        apiKey: env.ULTRON_LLM_API_KEY,
        chatModel: env.ULTRON_CHAT_MODEL,
        fallbackChatModel: env.ULTRON_CHAT_FALLBACK_MODEL,
        embeddingModel: env.ULTRON_EMBEDDING_MODEL,
        embeddingDimensions: EMBEDDING_DIMENSIONS,
        timeoutMs: env.ULTRON_LLM_TIMEOUT_MS,
      });
  }
}

/**
 * The active provider. Chat and embeddings come from ULTRON_MODEL_PROVIDER; web search and video
 * summaries are switched separately (ULTRON_SEARCH_PROVIDER, ULTRON_VIDEO_PROVIDER), so any mix of
 * paid and local works. Tools only ever see this one ModelProvider.
 */
export function getModelProvider(): ModelProvider {
  if (provider) return provider;
  const env = getEnv();
  // Every model call is counted against the daily cap first; locally it protects the machine, not a bill.
  const base = meteredProvider(chatProvider(env), getSpendGuard());
  const gemini = () => (base.id === "gemini" ? base : meteredProvider(geminiProvider(env), getSpendGuard()));

  const search: ModelProvider["search"] =
    env.ULTRON_SEARCH_PROVIDER === "gemini"
      ? gemini().search
      : env.SEARXNG_URL
        ? createSearxngSearch({ baseUrl: env.SEARXNG_URL, model: base })
        : async () => ({ error: "search_unavailable", hint: "Web search is set to SearXNG but SEARXNG_URL is not set. See docs/LOCAL.md." });

  let watchVideo: ModelProvider["watchVideo"];
  if (env.ULTRON_VIDEO_PROVIDER === "gemini") {
    watchVideo = gemini().watchVideo;
  } else {
    // Videos without captions are transcribed by the local speech server, when it is the voice provider.
    let voice: ReturnType<typeof getVoice> | null = null;
    try {
      voice = getVoice();
    } catch {
      voice = null;
    }
    const local = voice && !("missing" in voice) && voice.provider === "openai-compatible" ? voice : null;
    const max = Number(process.env.ULTRON_VIDEO_MAX_AUDIO_MINUTES);
    watchVideo = createTranscriptVideo({
      ytdlp: createYtDlp(env.ULTRON_YTDLP_PATH ?? "yt-dlp"),
      model: base,
      transcribe: local ? (audio, filename) => local.client.transcribe(audio, filename) : undefined,
      maxAudioMinutes: Number.isFinite(max) && max > 0 ? max : 30,
    }).watchVideo;
  }

  provider = { ...base, ...(search ? { search } : {}), ...(watchVideo ? { watchVideo } : {}) };
  return provider;
}

export type * from "./types";

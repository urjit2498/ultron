import "server-only";
import { z } from "zod";

const optionalString = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v))
  .optional();

/** Empty strings (as copied from .env.example) count as unset. */
const blankAsUnset = (v: unknown) => (v === "" ? undefined : v);

const LOCAL_LLM_URL = "http://127.0.0.1:11434/v1";
const LOCAL_VOICE_URL = "http://127.0.0.1:8000/v1";

const envSchema = z
  .object({
  // Auth
  AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  ALLOWED_GOOGLE_ACCOUNT: z.email(),

  // Data
  DATABASE_URL: z.url(),

  // Model provider. Model ids are configuration, never code.
  // "gemini" (paid/free tier, needs a key) or "openai-compatible" (Ollama, llama.cpp, LM Studio, vLLM: free, local).
  ULTRON_MODEL_PROVIDER: z.preprocess(blankAsUnset, z.enum(["gemini", "openai-compatible"]).default("gemini")),
  ULTRON_CHAT_MODEL: z.string().min(1),
  ULTRON_CHAT_FALLBACK_MODEL: optionalString,
  ULTRON_EMBEDDING_MODEL: optionalString,
  /** Required only when Gemini is used for chat, search or video (checked below). */
  GOOGLE_GENERATIVE_AI_API_KEY: optionalString,

  // Local (OpenAI-compatible) model server, e.g. Ollama.
  ULTRON_LLM_BASE_URL: z.preprocess(blankAsUnset, z.url().default(LOCAL_LLM_URL)),
  /** Optional: most local servers need no key. Never logged. */
  ULTRON_LLM_API_KEY: optionalString,
  ULTRON_LLM_TIMEOUT_MS: z.preprocess((v) => (v === "" || v === undefined ? undefined : Number(v)), z.number().int().min(1000).default(120_000)),

  // Voice: "elevenlabs" (paid) or "openai-compatible" (Speaches with Whisper + Kokoro: free, local).
  ULTRON_VOICE_PROVIDER: z.preprocess(blankAsUnset, z.enum(["elevenlabs", "openai-compatible"]).default("elevenlabs")),
  ULTRON_VOICE_BASE_URL: z.preprocess(blankAsUnset, z.url().default(LOCAL_VOICE_URL)),
  ULTRON_VOICE_API_KEY: optionalString,
  ULTRON_STT_MODEL: optionalString,
  ULTRON_TTS_MODEL: optionalString,
  ULTRON_TTS_VOICE: optionalString,

  // Web search: "gemini" (Google Search grounding, needs billing) or "searxng" (self-hosted, free).
  // Unset: follows the model provider (gemini -> gemini, openai-compatible -> searxng).
  ULTRON_SEARCH_PROVIDER: z.preprocess(blankAsUnset, z.enum(["gemini", "searxng"]).optional()),
  SEARXNG_URL: z.preprocess(blankAsUnset, z.url().optional()),

  // Video summaries: "gemini" (the model watches the video) or "transcript" (yt-dlp captions, Whisper fallback).
  // Unset: follows the model provider (gemini -> gemini, openai-compatible -> transcript).
  ULTRON_VIDEO_PROVIDER: z.preprocess(blankAsUnset, z.enum(["gemini", "transcript"]).optional()),
  ULTRON_YTDLP_PATH: optionalString,

  // Later milestones: optional until the feature that needs them ships.
  ELEVENLABS_API_KEY: optionalString,
  ELEVENLABS_VOICE_ID: optionalString,
  ELEVENLABS_TTS_MODEL: optionalString,
  ELEVENLABS_STT_MODEL: optionalString,
  YOUTUBE_API_KEY: optionalString,
  TOKEN_ENCRYPTION_KEY: optionalString.refine(
    (v) => v === undefined || Buffer.from(v, "base64").length === 32,
    "must be 32 random bytes, base64-encoded",
  ),
  })
  .transform((env) => ({
    ...env,
    ULTRON_SEARCH_PROVIDER: env.ULTRON_SEARCH_PROVIDER ?? (env.ULTRON_MODEL_PROVIDER === "gemini" ? "gemini" : "searxng"),
    ULTRON_VIDEO_PROVIDER: env.ULTRON_VIDEO_PROVIDER ?? (env.ULTRON_MODEL_PROVIDER === "gemini" ? "gemini" : "transcript"),
  }))
  .superRefine((env, ctx) => {
    // The Gemini key is required only when something actually uses Gemini.
    const usesGemini = env.ULTRON_MODEL_PROVIDER === "gemini" || env.ULTRON_SEARCH_PROVIDER === "gemini" || env.ULTRON_VIDEO_PROVIDER === "gemini";
    if (usesGemini && !env.GOOGLE_GENERATIVE_AI_API_KEY) ctx.addIssue({ code: "custom", path: ["GOOGLE_GENERATIVE_AI_API_KEY"], message: "is required while a Gemini provider is selected" });
  });

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvError";
  }
}

/** Validates a raw environment. Problems name the variable, never its value. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((issue) => {
        const name = issue.path.join(".");
        return raw[name] === undefined || raw[name] === "" ? `${name} is missing` : `${name} ${issue.message}`;
      }),
    );
  }
  return result.data;
}

export type VoiceConfig = { apiKey: string; defaultVoiceId: string; ttsModel: string; sttModel: string };

export type LocalVoiceConfig = { baseUrl: string; apiKey?: string; sttModel: string; ttsModel: string; defaultVoiceId: string };

/** Defaults sized for a modest machine (CPU works). Override with ULTRON_STT_MODEL / ULTRON_TTS_MODEL / ULTRON_TTS_VOICE. */
export const LOCAL_VOICE_DEFAULTS = {
  sttModel: "Systran/faster-whisper-small",
  ttsModel: "speaches-ai/Kokoro-82M-v1.0-ONNX",
  voice: "bm_george",
} as const;

export type SelectedVoiceConfig = { provider: "elevenlabs"; config: VoiceConfig } | { provider: "openai-compatible"; config: LocalVoiceConfig };

/** The chosen voice provider's settings, or the names of the missing variables. A local server needs no key. */
export function selectedVoiceConfig(env: Env): SelectedVoiceConfig | { missing: string[] } {
  if (env.ULTRON_VOICE_PROVIDER === "openai-compatible") {
    return {
      provider: "openai-compatible",
      config: {
        baseUrl: env.ULTRON_VOICE_BASE_URL,
        ...(env.ULTRON_VOICE_API_KEY ? { apiKey: env.ULTRON_VOICE_API_KEY } : {}),
        sttModel: env.ULTRON_STT_MODEL ?? LOCAL_VOICE_DEFAULTS.sttModel,
        ttsModel: env.ULTRON_TTS_MODEL ?? LOCAL_VOICE_DEFAULTS.ttsModel,
        defaultVoiceId: env.ULTRON_TTS_VOICE ?? LOCAL_VOICE_DEFAULTS.voice,
      },
    };
  }
  const result = voiceConfig(env);
  return "missing" in result ? result : { provider: "elevenlabs", config: result.config };
}

/** ElevenLabs voice is enabled only when every ElevenLabs value is present; returns the missing names otherwise. */
export function voiceConfig(env: Env): { config: VoiceConfig } | { missing: string[] } {
  const entries = {
    ELEVENLABS_API_KEY: env.ELEVENLABS_API_KEY,
    ELEVENLABS_VOICE_ID: env.ELEVENLABS_VOICE_ID,
    ELEVENLABS_TTS_MODEL: env.ELEVENLABS_TTS_MODEL,
    ELEVENLABS_STT_MODEL: env.ELEVENLABS_STT_MODEL,
  };
  const missing = Object.entries(entries).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return { missing };
  return {
    config: {
      apiKey: entries.ELEVENLABS_API_KEY!,
      defaultVoiceId: entries.ELEVENLABS_VOICE_ID!,
      ttsModel: entries.ELEVENLABS_TTS_MODEL!,
      sttModel: entries.ELEVENLABS_STT_MODEL!,
    },
  };
}

let cached: Env | undefined;

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

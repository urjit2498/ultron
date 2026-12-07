import "server-only";
import { z } from "zod";

const optionalString = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v))
  .optional();

const envSchema = z.object({
  // Auth
  AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  ALLOWED_GOOGLE_ACCOUNT: z.email(),

  // Data
  DATABASE_URL: z.url(),

  // Model provider. Model ids are configuration, never code.
  ULTRON_MODEL_PROVIDER: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["gemini"]).default("gemini")),
  ULTRON_CHAT_MODEL: z.string().min(1),
  ULTRON_CHAT_FALLBACK_MODEL: optionalString,
  ULTRON_EMBEDDING_MODEL: optionalString,
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1),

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

/** Voice is enabled only when every ElevenLabs value is present; returns the missing names otherwise. */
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

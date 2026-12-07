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
  ULTRON_EMBEDDING_MODEL: optionalString,
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1),

  // Later milestones: optional until the feature that needs them ships.
  ELEVENLABS_API_KEY: optionalString,
  ELEVENLABS_VOICE_ID: optionalString,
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

let cached: Env | undefined;

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

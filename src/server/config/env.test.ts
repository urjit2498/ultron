import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EnvError, parseEnv, voiceConfig } from "./env";

const valid = {
  AUTH_SECRET: "x".repeat(32),
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_CLIENT_SECRET: "client-secret",
  ALLOWED_GOOGLE_ACCOUNT: "owner@example.com",
  DATABASE_URL: "postgres://user:pass@host/db",
  ULTRON_CHAT_MODEL: "some-model",
  GOOGLE_GENERATIVE_AI_API_KEY: "key",
};

function problemsFor(raw: Record<string, string | undefined>): string[] {
  try {
    parseEnv(raw);
  } catch (error) {
    if (error instanceof EnvError) return error.problems;
    throw error;
  }
  return [];
}

describe("parseEnv", () => {
  it("accepts a complete environment and defaults the provider to gemini", () => {
    const env = parseEnv(valid);
    expect(env.ULTRON_MODEL_PROVIDER).toBe("gemini");
    expect(env.ELEVENLABS_API_KEY).toBeUndefined();
  });

  it("treats an empty provider (as copied from .env.example) as the default", () => {
    expect(parseEnv({ ...valid, ULTRON_MODEL_PROVIDER: "" }).ULTRON_MODEL_PROVIDER).toBe("gemini");
  });

  it("names every missing required variable", () => {
    const problems = problemsFor({});
    for (const name of Object.keys(valid)) expect(problems).toContain(`${name} is missing`);
  });

  it("treats empty strings as missing", () => {
    expect(problemsFor({ ...valid, GOOGLE_CLIENT_ID: "" })).toEqual(["GOOGLE_CLIENT_ID is missing"]);
  });

  it("never includes values in error messages", () => {
    const secret = "short-secret-value";
    const error = (() => {
      try {
        parseEnv({ ...valid, AUTH_SECRET: secret });
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.message).toContain("AUTH_SECRET");
    expect(error?.message).not.toContain(secret);
  });

  it("rejects an invalid allowlist email and an unknown provider", () => {
    const problems = problemsFor({ ...valid, ALLOWED_GOOGLE_ACCOUNT: "not-an-email", ULTRON_MODEL_PROVIDER: "other" });
    expect(problems.some((p) => p.startsWith("ALLOWED_GOOGLE_ACCOUNT"))).toBe(true);
    expect(problems.some((p) => p.startsWith("ULTRON_MODEL_PROVIDER"))).toBe(true);
  });

  it("enables voice only when every ElevenLabs value is set", () => {
    expect(voiceConfig(parseEnv({ ...valid, ELEVENLABS_API_KEY: "k", ELEVENLABS_VOICE_ID: "v" }))).toEqual({
      missing: ["ELEVENLABS_TTS_MODEL", "ELEVENLABS_STT_MODEL"],
    });
    const full = { ...valid, ELEVENLABS_API_KEY: "k", ELEVENLABS_VOICE_ID: "v", ELEVENLABS_TTS_MODEL: "t", ELEVENLABS_STT_MODEL: "s" };
    expect(voiceConfig(parseEnv(full))).toEqual({ config: { apiKey: "k", defaultVoiceId: "v", ttsModel: "t", sttModel: "s" } });
  });

  it("validates TOKEN_ENCRYPTION_KEY length when present", () => {
    expect(problemsFor({ ...valid, TOKEN_ENCRYPTION_KEY: Buffer.from("too short").toString("base64") })).toHaveLength(1);
    expect(problemsFor({ ...valid, TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64") })).toEqual([]);
  });
});

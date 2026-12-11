import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EnvError, LOCAL_VOICE_DEFAULTS, parseEnv, selectedVoiceConfig, voiceConfig } from "./env";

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
    // The Gemini key is checked once the rest is valid (it depends on which providers are chosen).
    for (const name of Object.keys(valid).filter((n) => n !== "GOOGLE_GENERATIVE_AI_API_KEY")) expect(problems).toContain(`${name} is missing`);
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

  it("requires the Gemini key only while a Gemini provider is selected", () => {
    const noKey: Record<string, string> = { ...valid };
    delete noKey.GOOGLE_GENERATIVE_AI_API_KEY;
    expect(problemsFor(noKey)).toEqual(["GOOGLE_GENERATIVE_AI_API_KEY is missing"]);
    const local = parseEnv({ ...noKey, ULTRON_MODEL_PROVIDER: "openai-compatible" });
    expect(local.ULTRON_MODEL_PROVIDER).toBe("openai-compatible");
    expect(local.ULTRON_LLM_BASE_URL).toBe("http://127.0.0.1:11434/v1");
    // A local brain with Gemini search still needs the key.
    expect(problemsFor({ ...noKey, ULTRON_MODEL_PROVIDER: "openai-compatible", ULTRON_SEARCH_PROVIDER: "gemini" })).toEqual(["GOOGLE_GENERATIVE_AI_API_KEY is missing"]);
  });

  it("defaults search and video to follow the model provider", () => {
    const paid = parseEnv(valid);
    expect([paid.ULTRON_SEARCH_PROVIDER, paid.ULTRON_VIDEO_PROVIDER]).toEqual(["gemini", "gemini"]);
    const local = parseEnv({ ...valid, ULTRON_MODEL_PROVIDER: "openai-compatible" });
    expect([local.ULTRON_SEARCH_PROVIDER, local.ULTRON_VIDEO_PROVIDER]).toEqual(["searxng", "transcript"]);
    const mixed = parseEnv({ ...valid, ULTRON_SEARCH_PROVIDER: "searxng", ULTRON_VIDEO_PROVIDER: "" });
    expect([mixed.ULTRON_SEARCH_PROVIDER, mixed.ULTRON_VIDEO_PROVIDER]).toEqual(["searxng", "gemini"]);
  });

  it("rejects unknown search or voice providers and a malformed local URL", () => {
    const problems = problemsFor({ ...valid, ULTRON_SEARCH_PROVIDER: "bing", ULTRON_VOICE_PROVIDER: "x", ULTRON_LLM_BASE_URL: "not a url" });
    expect(problems.map((p) => p.split(" ")[0])).toEqual(expect.arrayContaining(["ULTRON_SEARCH_PROVIDER", "ULTRON_VOICE_PROVIDER", "ULTRON_LLM_BASE_URL"]));
  });

  it("turns local voice on without any key, with modest default models", () => {
    const env = parseEnv({ ...valid, ULTRON_VOICE_PROVIDER: "openai-compatible" });
    expect(selectedVoiceConfig(env)).toEqual({
      provider: "openai-compatible",
      config: { baseUrl: "http://127.0.0.1:8000/v1", sttModel: LOCAL_VOICE_DEFAULTS.sttModel, ttsModel: LOCAL_VOICE_DEFAULTS.ttsModel, defaultVoiceId: "bm_george" },
    });
    expect(selectedVoiceConfig(parseEnv(valid))).toEqual({ missing: ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "ELEVENLABS_TTS_MODEL", "ELEVENLABS_STT_MODEL"] });
  });
});

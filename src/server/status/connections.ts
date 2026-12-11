import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { driverFor } from "@/server/db/driver";
import { connections, googleAccounts } from "@/server/db/schema";

export type ConnectionState = "working" | "configured" | "not-configured" | "not-connected" | "error";

export type ConnectionStatus = {
  id: string;
  name: string;
  state: ConnectionState;
  detail: string;
};

const present = (v: string | undefined) => typeof v === "string" && v.trim() !== "";

/**
 * Real status only. "configured" means the key is set but has not been exercised;
 * "working" means a live check succeeded just now.
 */
export async function getConnectionStatuses(env: Record<string, string | undefined> = process.env): Promise<ConnectionStatus[]> {
  const statuses: ConnectionStatus[] = [];

  let dbOk = false;
  let connected: string[] = [];
  let accounts: { label: string; status: string }[] = [];
  if (!present(env.DATABASE_URL)) {
    statuses.push({ id: "database", name: "Database", state: "not-configured", detail: "DATABASE_URL is not set" });
  } else {
    try {
      await getDb().execute(sql`select 1`);
      dbOk = true;
      const rows = await getDb().select({ provider: connections.provider, status: connections.status }).from(connections);
      connected = rows.filter((r) => r.status === "connected").map((r) => r.provider);
      accounts = await getDb().select({ label: googleAccounts.label, status: googleAccounts.status }).from(googleAccounts);
      statuses.push({ id: "database", name: "Database", state: "working", detail: driverFor(env.DATABASE_URL!) === "neon-http" ? "Neon Postgres reachable" : "Local Postgres reachable" });
    } catch {
      statuses.push({ id: "database", name: "Database", state: "error", detail: "Could not reach the database or the schema is not migrated" });
    }
  }

  const model = env.ULTRON_CHAT_MODEL;
  const host = (url: string | undefined, fallback: string) => {
    try {
      return new URL(url || fallback).host;
    } catch {
      return "an invalid URL";
    }
  };
  if (env.ULTRON_MODEL_PROVIDER === "openai-compatible") {
    // Host name only: never the full URL or a key.
    statuses.push(
      present(model)
        ? { id: "local_llm", name: "Local AI model", state: "configured", detail: `${host(env.ULTRON_LLM_BASE_URL, "http://127.0.0.1:11434/v1")} · chat ${model}${present(env.ULTRON_EMBEDDING_MODEL) ? ` · embeddings ${env.ULTRON_EMBEDDING_MODEL}` : ""}` }
        : { id: "local_llm", name: "Local AI model", state: "not-configured", detail: "ULTRON_CHAT_MODEL is not set" },
    );
  } else {
    statuses.push(
      present(env.GOOGLE_GENERATIVE_AI_API_KEY) && present(model)
        ? { id: "gemini", name: "Gemini", state: "configured", detail: `Key set · chat model ${model}` }
        : { id: "gemini", name: "Gemini", state: "not-configured", detail: "GOOGLE_GENERATIVE_AI_API_KEY or ULTRON_CHAT_MODEL is not set" },
    );
  }

  if (env.ULTRON_VOICE_PROVIDER === "openai-compatible") {
    statuses.push({
      id: "local_voice",
      name: "Local voice",
      state: "configured",
      detail: `${host(env.ULTRON_VOICE_BASE_URL, "http://127.0.0.1:8000/v1")} · Whisper speech-to-text, Kokoro speech`,
    });
  } else {
    statuses.push(
      present(env.ELEVENLABS_API_KEY) && present(env.ELEVENLABS_VOICE_ID) && present(env.ELEVENLABS_TTS_MODEL) && present(env.ELEVENLABS_STT_MODEL)
        ? { id: "elevenlabs", name: "ElevenLabs voice", state: "configured", detail: `Key set · speech ${env.ELEVENLABS_TTS_MODEL}, transcription ${env.ELEVENLABS_STT_MODEL}` }
        : { id: "elevenlabs", name: "ElevenLabs voice", state: "not-configured", detail: "Needs ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID, ELEVENLABS_TTS_MODEL and ELEVENLABS_STT_MODEL" },
    );
  }

  const localModel = env.ULTRON_MODEL_PROVIDER === "openai-compatible";
  const search = env.ULTRON_SEARCH_PROVIDER || (localModel ? "searxng" : "gemini");
  statuses.push(
    search === "searxng"
      ? present(env.SEARXNG_URL)
        ? { id: "search", name: "Web search", state: "configured", detail: `SearXNG at ${host(env.SEARXNG_URL, "")}` }
        : { id: "search", name: "Web search", state: "not-configured", detail: "SearXNG is selected but SEARXNG_URL is not set" }
      : { id: "search", name: "Web search", state: present(env.GOOGLE_GENERATIVE_AI_API_KEY) ? "configured" : "not-configured", detail: "Gemini Google Search grounding (needs billing on the key's project)" },
  );
  const video = env.ULTRON_VIDEO_PROVIDER || (localModel ? "transcript" : "gemini");
  statuses.push({
    id: "video",
    name: "Video summaries",
    state: "configured",
    detail: video === "transcript" ? `Captions via ${env.ULTRON_YTDLP_PATH || "yt-dlp"}${env.ULTRON_VOICE_PROVIDER === "openai-compatible" ? ", local Whisper when there are none" : ""}` : "Gemini watches the video",
  });

  const ok = accounts.filter((a) => a.status === "connected").map((a) => a.label);
  const bad = accounts.filter((a) => a.status !== "connected").map((a) => a.label);
  const legacy = connected.includes("google_calendar");
  statuses.push(
    bad.length
      ? { id: "google_calendar", name: "Google Calendar", state: "error", detail: `${bad.join(", ")}: access expired or revoked · reconnect on Meetings` }
      : ok.length || legacy
        ? { id: "google_calendar", name: "Google Calendar", state: "working", detail: ok.length ? `${ok.join(", ")} connected · manage on Meetings` : "Connected · manage it on Meetings" }
        : { id: "google_calendar", name: "Google Calendar", state: "not-connected", detail: dbOk ? "Connect it on Meetings" : "Unknown while the database is unavailable" },
  );

  statuses.push(
    present(env.YOUTUBE_API_KEY)
      ? { id: "youtube", name: "YouTube", state: "configured", detail: "Key set · search uses the YouTube Data API" }
      : { id: "youtube", name: "YouTube", state: "not-configured", detail: "No key · video search falls back to yt-dlp" },
  );

  return statuses;
}

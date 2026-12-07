import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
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
      statuses.push({ id: "database", name: "Database", state: "working", detail: "Neon Postgres reachable" });
    } catch {
      statuses.push({ id: "database", name: "Database", state: "error", detail: "Could not reach the database or the schema is not migrated" });
    }
  }

  const model = env.ULTRON_CHAT_MODEL;
  statuses.push(
    present(env.GOOGLE_GENERATIVE_AI_API_KEY) && present(model)
      ? { id: "gemini", name: "Gemini", state: "configured", detail: `Key set · chat model ${model}` }
      : { id: "gemini", name: "Gemini", state: "not-configured", detail: "GOOGLE_GENERATIVE_AI_API_KEY or ULTRON_CHAT_MODEL is not set" },
  );

  statuses.push(
    present(env.ELEVENLABS_API_KEY) && present(env.ELEVENLABS_VOICE_ID) && present(env.ELEVENLABS_TTS_MODEL) && present(env.ELEVENLABS_STT_MODEL)
      ? { id: "elevenlabs", name: "ElevenLabs voice", state: "configured", detail: `Key set · speech ${env.ELEVENLABS_TTS_MODEL}, transcription ${env.ELEVENLABS_STT_MODEL}` }
      : { id: "elevenlabs", name: "ElevenLabs voice", state: "not-configured", detail: "Needs ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID, ELEVENLABS_TTS_MODEL and ELEVENLABS_STT_MODEL" },
  );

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
      ? { id: "youtube", name: "YouTube", state: "configured", detail: "Key set · YouTube tools arrive in M5" }
      : { id: "youtube", name: "YouTube", state: "not-configured", detail: "YouTube tools arrive in M5" },
  );

  return statuses;
}

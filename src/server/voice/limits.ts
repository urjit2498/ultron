export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // ~10 min of Opus; push-to-talk turns are far shorter
export const MAX_SPEAK_CHARS = 1500;

const AUDIO_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/aac"];

export type AudioCheck = { ok: true; filename: string } | { ok: false; status: 400 | 413 | 415; error: string };

/** Validates a recorded clip before it is sent to speech-to-text. */
export function checkAudio(file: unknown): AudioCheck {
  if (!(file instanceof Blob)) return { ok: false, status: 400, error: "Missing audio" };
  if (file.size === 0) return { ok: false, status: 400, error: "Empty recording" };
  if (file.size > MAX_AUDIO_BYTES) return { ok: false, status: 413, error: "Recording is too long" };
  const type = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!AUDIO_TYPES.includes(type)) return { ok: false, status: 415, error: "Unsupported audio format" };
  const ext = type === "audio/mpeg" ? "mp3" : type === "audio/x-wav" ? "wav" : type.slice("audio/".length);
  return { ok: true, filename: `turn.${ext}` };
}

/** Turns a provider failure into a message that's safe to show the owner. */
export function voiceErrorMessage(status: number, reason: string | null): string {
  if (reason === "local_unreachable") return "The local voice server isn't running. Start it with: docker compose -f docker-compose.local.yml up -d speaches";
  if (reason === "local_timeout") return "The local voice server is still loading its model. Try again in a moment.";
  if (reason === "local_model_missing") return "The local voice model isn't downloaded yet. See docs/LOCAL.md, step 'Download the voice models'.";
  if (reason === "local_http") return "The local voice server failed. Check its logs (docker compose logs speaches).";
  if (reason === "missing_permissions") return "The ElevenLabs key is missing a permission. Enable Text to Speech, Speech to Text and Voices on the key.";
  if (status === 401) return "The ElevenLabs key was rejected.";
  if (status === 429) return "ElevenLabs is rate-limiting or out of credits. Try again shortly.";
  return "The voice service failed. Try again.";
}

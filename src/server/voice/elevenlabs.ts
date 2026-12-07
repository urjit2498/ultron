// ElevenLabs over plain HTTP (no SDK). Server-only by construction: the key is a constructor argument.

const BASE = "https://api.elevenlabs.io";

export type Voice = { id: string; name: string; description: string | null; previewUrl: string | null };

export class VoiceProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** ElevenLabs' machine-readable reason, e.g. "missing_permissions". Never contains the key. */
    readonly reason: string | null,
  ) {
    super(message);
    this.name = "VoiceProviderError";
  }
}

export type ElevenLabsClient = {
  transcribe(audio: Blob, filename: string): Promise<{ text: string; languageCode: string | null }>;
  /** Returns an MP3 byte stream, starting as soon as the first audio is ready. */
  synthesize(text: string, voiceId: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>>;
  listVoices(): Promise<Voice[]>;
};

async function fail(response: Response, what: string): Promise<never> {
  let reason: string | null = null;
  let message = `${what} failed (${response.status})`;
  try {
    const body = (await response.json()) as { detail?: { status?: string; message?: string } | string };
    if (typeof body.detail === "object" && body.detail) {
      reason = body.detail.status ?? null;
      if (body.detail.message) message = `${what} failed: ${body.detail.message}`;
    }
  } catch {
    // Non-JSON error body; keep the generic message.
  }
  throw new VoiceProviderError(message, response.status, reason);
}

export function createElevenLabsClient(
  { apiKey, ttsModel, sttModel }: { apiKey: string; ttsModel: string; sttModel: string },
  fetchImpl: typeof fetch = fetch,
): ElevenLabsClient {
  const headers = { "xi-api-key": apiKey };

  return {
    async transcribe(audio, filename) {
      const form = new FormData();
      form.append("model_id", sttModel);
      // No "[notification sound]"-style labels; language is auto-detected (English, Hindi, Hinglish).
      form.append("tag_audio_events", "false");
      form.append("file", audio, filename);
      const response = await fetchImpl(`${BASE}/v1/speech-to-text`, { method: "POST", headers, body: form });
      if (!response.ok) await fail(response, "Speech-to-text");
      const body = (await response.json()) as { text?: string; language_code?: string };
      return { text: (body.text ?? "").trim(), languageCode: body.language_code ?? null };
    },

    async synthesize(text, voiceId, signal) {
      const response = await fetchImpl(
        `${BASE}/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({ text, model_id: ttsModel }),
          signal,
        },
      );
      if (!response.ok || !response.body) await fail(response, "Text-to-speech");
      return response.body!;
    },

    async listVoices() {
      const response = await fetchImpl(`${BASE}/v1/voices`, { headers });
      if (!response.ok) await fail(response, "Listing voices");
      const body = (await response.json()) as {
        voices?: { voice_id: string; name: string; description?: string | null; preview_url?: string | null }[];
      };
      return (body.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name, description: v.description ?? null, previewUrl: v.preview_url ?? null }));
    },
  };
}

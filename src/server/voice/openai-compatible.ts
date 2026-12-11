// Any OpenAI-compatible speech server over plain fetch. Built for Speaches (Whisper speech-to-text,
// Kokoro text-to-speech), which runs free on the owner's own machine.

import type { LocalVoiceConfig } from "@/server/config/env";
import { VoiceProviderError, type SpeechProvider, type Voice } from "./types";

/** First requests load the model into memory, which can take a minute. */
const WARMUP_TIMEOUT_MS = 90_000;

/** The vocabulary hint Whisper reads before transcribing: keeps the assistant's name spelled right. */
export const TRANSCRIBE_PROMPT = "ULTRON. Hey ULTRON, aaj ka plan kya hai? Hindi, English and Hinglish.";

const ACCENTS: Record<string, string> = {
  a: "American",
  b: "British",
  e: "Spanish",
  f: "French",
  h: "Hindi",
  i: "Italian",
  j: "Japanese",
  p: "Portuguese",
  z: "Mandarin",
};

/** Kokoro ids look like "bm_george": accent letter, gender letter, name. Others are shown as-is. */
export function describeVoice(id: string, language?: string | null, gender?: string | null): { name: string; description: string | null } {
  const m = id.match(/^([a-z])([fm])_([a-z0-9]+)$/i);
  if (m) {
    const name = m[3]!.charAt(0).toUpperCase() + m[3]!.slice(1);
    return { name, description: `${ACCENTS[m[1]!.toLowerCase()] ?? language ?? "Voice"} · ${m[2]!.toLowerCase() === "m" ? "male" : "female"}` };
  }
  const parts = [language, gender].filter(Boolean);
  return { name: id, description: parts.length ? parts.join(" · ") : null };
}

export function createOpenAICompatibleSpeech(config: Pick<LocalVoiceConfig, "baseUrl" | "apiKey" | "sttModel" | "ttsModel">, fetchImpl: typeof fetch = fetch): SpeechProvider {
  const base = config.baseUrl.replace(/\/+$/, "");
  const host = (() => {
    try {
      return new URL(base).host;
    } catch {
      return base;
    }
  })();
  const auth: Record<string, string> = config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {};

  async function call(path: string, init: RequestInit, what: string, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(WARMUP_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, { ...init, headers: { ...auth, ...(init.headers as Record<string, string>) }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (timeout.aborted) throw new VoiceProviderError(`${what} timed out after ${WARMUP_TIMEOUT_MS / 1000} s`, 504, "local_timeout");
      throw new VoiceProviderError(`The local voice server isn't reachable at ${host}`, 503, "local_unreachable");
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      const missingModel = response.status === 404 && /model/i.test(detail);
      throw new VoiceProviderError(`${what} failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`, response.status, missingModel ? "local_model_missing" : "local_http");
    }
    return response;
  }

  return {
    async transcribe(audio, filename) {
      const form = new FormData();
      form.append("model", config.sttModel);
      form.append("response_format", "verbose_json");
      form.append("prompt", TRANSCRIBE_PROMPT);
      form.append("file", audio, filename);
      const response = await call("/audio/transcriptions", { method: "POST", body: form }, "Speech-to-text");
      const body = (await response.json().catch(() => ({}))) as { text?: string; language?: string };
      return { text: (body.text ?? "").trim(), languageCode: body.language ?? null };
    },

    async synthesize(text, voiceId, signal) {
      const response = await call(
        "/audio/speech",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({ model: config.ttsModel, voice: voiceId, input: text, response_format: "mp3" }),
        },
        "Text-to-speech",
        signal,
      );
      if (!response.body) throw new VoiceProviderError("Text-to-speech returned no audio", 502, "local_http");
      return response.body;
    },

    async listVoices(): Promise<Voice[]> {
      const response = await call("/audio/voices", { method: "GET" }, "Listing voices");
      const body = (await response.json()) as { voices?: { id?: string; name?: string; language?: string; gender?: string; model_id?: string }[] };
      const seen = new Set<string>();
      const voices: Voice[] = [];
      for (const v of body.voices ?? []) {
        const id = v.id ?? v.name;
        if (!id || seen.has(id)) continue;
        // Only voices of the configured speech model can be used with it.
        if (v.model_id && v.model_id !== config.ttsModel) continue;
        seen.add(id);
        voices.push({ id, ...describeVoice(id, v.language, v.gender), previewUrl: null });
      }
      return voices;
    },
  };
}

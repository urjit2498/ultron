// ULTRON's speech interface. ElevenLabs (paid) and any OpenAI-compatible speech server (Speaches with
// Whisper + Kokoro: free, local) implement it; routes never see which one is active.

export type Voice = { id: string; name: string; description: string | null; previewUrl: string | null };

export type Transcript = { text: string; languageCode: string | null };

export interface SpeechProvider {
  transcribe(audio: Blob, filename: string): Promise<Transcript>;
  /** Returns an MP3 byte stream, starting as soon as the first audio is ready. */
  synthesize(text: string, voiceId: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>>;
  listVoices(): Promise<Voice[]>;
}

export class VoiceProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Machine-readable reason, e.g. ElevenLabs' "missing_permissions" or "local_unreachable". Never contains a key. */
    readonly reason: string | null,
  ) {
    super(message);
    this.name = "VoiceProviderError";
  }
}

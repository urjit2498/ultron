import { describe, expect, it, vi } from "vitest";
import { createElevenLabsClient, VoiceProviderError } from "./elevenlabs";
import { checkAudio, MAX_AUDIO_BYTES, voiceErrorMessage } from "./limits";
import { cleanTranscript } from "./transcript";

const config = { apiKey: "sk_test_key", ttsModel: "tts-model", sttModel: "stt-model" };

function fakeFetch(response: Response) {
  return vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => response);
}

describe("ElevenLabs client", () => {
  it("transcribes with the configured model and key header", async () => {
    const fetch = fakeFetch(Response.json({ text: "  what time is it  ", language_code: "en" }));
    const client = createElevenLabsClient(config, fetch as typeof globalThis.fetch);
    const result = await client.transcribe(new Blob(["x"], { type: "audio/webm" }), "turn.webm");

    expect(result).toEqual({ text: "what time is it", languageCode: "en" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect((init!.headers as Record<string, string>)["xi-api-key"]).toBe("sk_test_key");
    const form = init!.body as FormData;
    expect(form.get("model_id")).toBe("stt-model");
    expect((form.get("file") as File).name).toBe("turn.webm");
  });

  it("streams speech for the chosen voice with the configured model", async () => {
    const audio = new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "audio/mpeg" } });
    const fetch = fakeFetch(audio);
    const client = createElevenLabsClient(config, fetch as typeof globalThis.fetch);
    const stream = await client.synthesize("Hello.", "JBFqnCBsd6RMkjVDRZzb");

    expect(stream).toBeInstanceOf(ReadableStream);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe("https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/stream?output_format=mp3_44100_128");
    expect(JSON.parse(init!.body as string)).toEqual({ text: "Hello.", model_id: "tts-model" });
  });

  it("maps voices", async () => {
    const fetch = fakeFetch(Response.json({ voices: [{ voice_id: "v1", name: "George", preview_url: "https://p.test/a.mp3" }] }));
    const voices = await createElevenLabsClient(config, fetch as typeof globalThis.fetch).listVoices();
    expect(voices).toEqual([{ id: "v1", name: "George", description: null, previewUrl: "https://p.test/a.mp3" }]);
  });

  it("surfaces ElevenLabs' reason without leaking the key", async () => {
    const fetch = fakeFetch(
      Response.json({ detail: { status: "missing_permissions", message: "The API key you used is missing the permission text_to_speech" } }, { status: 401 }),
    );
    const error = await createElevenLabsClient(config, fetch as typeof globalThis.fetch)
      .synthesize("Hi", "v1")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VoiceProviderError);
    expect(error).toMatchObject({ status: 401, reason: "missing_permissions" });
    expect((error as Error).message).not.toContain("sk_test_key");
  });
});

describe("voice limits", () => {
  it("accepts recorder formats and names the file by type", () => {
    expect(checkAudio(new Blob(["a"], { type: "audio/webm;codecs=opus" }))).toEqual({ ok: true, filename: "turn.webm" });
    expect(checkAudio(new Blob(["a"], { type: "audio/mp4" }))).toEqual({ ok: true, filename: "turn.mp4" });
    expect(checkAudio(new Blob(["a"], { type: "audio/mpeg" }))).toEqual({ ok: true, filename: "turn.mp3" });
  });

  it("rejects missing, empty, oversized and non-audio uploads", () => {
    expect(checkAudio(null)).toMatchObject({ ok: false, status: 400 });
    expect(checkAudio("text")).toMatchObject({ ok: false, status: 400 });
    expect(checkAudio(new Blob([], { type: "audio/webm" }))).toMatchObject({ ok: false, status: 400 });
    expect(checkAudio(new Blob([new Uint8Array(MAX_AUDIO_BYTES + 1)], { type: "audio/webm" }))).toMatchObject({ ok: false, status: 413 });
    expect(checkAudio(new Blob(["<svg/>"], { type: "image/svg+xml" }))).toMatchObject({ ok: false, status: 415 });
  });

  it("explains provider failures in owner-friendly terms", () => {
    expect(voiceErrorMessage(401, "missing_permissions")).toMatch(/missing a permission/);
    expect(voiceErrorMessage(401, null)).toMatch(/rejected/);
    expect(voiceErrorMessage(429, null)).toMatch(/rate-limiting/);
    expect(voiceErrorMessage(500, null)).toMatch(/failed/);
  });
});

describe("cleanTranscript", () => {
  it("removes non-speech annotations in any language", () => {
    expect(cleanTranscript("what is the distance to [अधिसूचना की आवाज़] Kalupur Railway Station?")).toBe("what is the distance to Kalupur Railway Station?");
    expect(cleanTranscript("[music] hello (laughs) there")).toBe("hello there");
  });

  it("keeps ordinary parentheses", () => {
    expect(cleanTranscript("book a table (for two) tonight")).toBe("book a table (for two) tonight");
  });

  it("fixes misheard wake names at the start only", () => {
    expect(cleanTranscript("Hey Alton, what time is it?")).toBe("Hey ULTRON, what time is it?");
    expect(cleanTranscript("ultra what's the weather")).toBe("ULTRON what's the weather");
    expect(cleanTranscript("I met Elton yesterday")).toBe("I met Elton yesterday");
  });

  it("keeps Hindi and Hinglish text intact", () => {
    expect(cleanTranscript("Hey Altron, aaj ka plan kya hai?")).toBe("Hey ULTRON, aaj ka plan kya hai?");
    expect(cleanTranscript("मुझे स्टेशन जाना है")).toBe("मुझे स्टेशन जाना है");
  });
});

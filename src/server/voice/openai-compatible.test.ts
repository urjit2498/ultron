import { describe, expect, it, vi } from "vitest";
import { voiceErrorMessage } from "./limits";
import { createOpenAICompatibleSpeech, describeVoice, TRANSCRIBE_PROMPT } from "./openai-compatible";
import { VoiceProviderError } from "./types";

const config = { baseUrl: "http://127.0.0.1:8000/v1/", sttModel: "Systran/faster-whisper-small", ttsModel: "speaches-ai/Kokoro-82M-v1.0-ONNX" };
type F = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
const fakeFetch = (impl: F) => vi.fn<F>(impl);

describe("local speech (Speaches)", () => {
  it("transcribes with the Whisper model, a name hint and the detected language", async () => {
    const fetch = fakeFetch(async () => Response.json({ text: "  Hey ULTRON, aaj ka plan kya hai? ", language: "hi" }));
    const result = await createOpenAICompatibleSpeech(config, fetch).transcribe(new Blob(["x"], { type: "audio/webm" }), "turn.webm");
    expect(result).toEqual({ text: "Hey ULTRON, aaj ka plan kya hai?", languageCode: "hi" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:8000/v1/audio/transcriptions");
    const form = init!.body as FormData;
    expect(form.get("model")).toBe("Systran/faster-whisper-small");
    expect(form.get("prompt")).toBe(TRANSCRIBE_PROMPT);
    expect((form.get("file") as File).name).toBe("turn.webm");
  });

  it("returns empty text for silence without an error", async () => {
    const fetch = fakeFetch(async () => Response.json({ text: "" }));
    expect(await createOpenAICompatibleSpeech(config, fetch).transcribe(new Blob(["x"]), "turn.webm")).toEqual({ text: "", languageCode: null });
  });

  it("streams mp3 speech for the chosen Kokoro voice and passes the abort signal", async () => {
    const fetch = fakeFetch(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "audio/mpeg" } }));
    const controller = new AbortController();
    const stream = await createOpenAICompatibleSpeech(config, fetch).synthesize("Hello.", "bm_george", controller.signal);
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    expect([...bytes]).toEqual([1, 2, 3]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:8000/v1/audio/speech");
    expect(JSON.parse(init!.body as string)).toEqual({ model: config.ttsModel, voice: "bm_george", input: "Hello.", response_format: "mp3" });
    controller.abort();
    expect(init!.signal!.aborted).toBe(true);
  });

  it("lists the speech model's voices with readable names", async () => {
    const fetch = fakeFetch(async () =>
      Response.json({
        voices: [
          { id: "bm_george", name: "bm_george", language: "en-gb", gender: "male", model_id: config.ttsModel },
          { id: "hf_alpha", name: "hf_alpha", language: "hi", gender: "female", model_id: config.ttsModel },
          { id: "en_US-amy", name: "en_US-amy", language: "en", gender: "female", model_id: "rhasspy/piper-voices" },
        ],
      }),
    );
    expect(await createOpenAICompatibleSpeech(config, fetch).listVoices()).toEqual([
      { id: "bm_george", name: "George", description: "British · male", previewUrl: null },
      { id: "hf_alpha", name: "Alpha", description: "Hindi · female", previewUrl: null },
    ]);
  });

  it("explains a server that isn't running and a missing model", async () => {
    const down = await createOpenAICompatibleSpeech(config, fakeFetch(async () => Promise.reject(new TypeError("fetch failed"))))
      .synthesize("x", "bm_george")
      .catch((e: unknown) => e);
    expect(down).toBeInstanceOf(VoiceProviderError);
    expect(down).toMatchObject({ reason: "local_unreachable" });
    expect(voiceErrorMessage(503, "local_unreachable")).toMatch(/isn't running/);

    const missing = await createOpenAICompatibleSpeech(config, fakeFetch(async () => new Response("Model 'x' not found", { status: 404 })))
      .transcribe(new Blob(["x"]), "a.webm")
      .catch((e: unknown) => e);
    expect(missing).toMatchObject({ reason: "local_model_missing" });
  });

  it("describes non-Kokoro voices as-is", () => {
    expect(describeVoice("en_US-amy-medium", "en", "female")).toEqual({ name: "en_US-amy-medium", description: "en · female" });
  });
});

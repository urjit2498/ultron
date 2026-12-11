import { describe, expect, it, vi } from "vitest";
import { createTranscriptVideo } from "./transcript";
import { chunkText, vttToText } from "./vtt";
import { createYtDlp, pickCaptionTrack, VideoError, type RunFile, type YtDlp } from "./ytdlp";

const VTT = `WEBVTT
Kind: captions
Language: en

00:00:00.000 --> 00:00:02.000 align:start position:0%
welcome<00:00:00.500><c> to</c><c> the</c> show

00:00:02.000 --> 00:00:04.000
welcome to the show
today we talk about React

00:00:04.000 --> 00:00:06.000
[Music]

00:00:06.000 --> 00:00:08.000
today we talk about React
architecture &amp; state
`;

describe("vttToText", () => {
  it("drops timing, tags, music labels and rolling duplicates", () => {
    expect(vttToText(VTT)).toBe("welcome to the show today we talk about React architecture & state");
  });
});

describe("chunkText", () => {
  it("splits on sentence boundaries under the size", () => {
    const chunks = chunkText("One two. Three four. Five six.", 12);
    expect(chunks).toEqual(["One two.", "Three four.", "Five six."]);
    expect(chunkText("short", 100)).toEqual(["short"]);
  });
});

describe("pickCaptionTrack", () => {
  const vtt = (url: string) => [{ ext: "json3", url: `${url}.json` }, { ext: "vtt", url }];

  it("prefers manual captions in the video's language", () => {
    expect(pickCaptionTrack({ language: "hi", subtitles: { en: vtt("en"), hi: vtt("hi") }, automaticCaptions: { "hi-orig": vtt("auto") } })).toEqual({ url: "hi", lang: "hi", automatic: false });
  });

  it("falls back to the original automatic track, not a machine translation", () => {
    expect(pickCaptionTrack({ language: null, subtitles: {}, automaticCaptions: { fr: vtt("fr"), "en-orig": vtt("orig"), en: vtt("en") } })).toMatchObject({ url: "orig", automatic: true });
    expect(pickCaptionTrack({ language: null, subtitles: { live_chat: vtt("chat") }, automaticCaptions: { de: vtt("de") } })).toBeNull();
  });
});

describe("yt-dlp runner", () => {
  it("passes the URL as a separate argument after --, never through a shell", async () => {
    const run = vi.fn<RunFile>(async () => ({ stdout: JSON.stringify({ id: "dQw4w9WgXcQ", title: "T", duration: 60, subtitles: {}, automatic_captions: {} }) }));
    const info = await createYtDlp("/opt/yt-dlp", run).info("dQw4w9WgXcQ");
    expect(info).toMatchObject({ id: "dQw4w9WgXcQ", title: "T", durationSeconds: 60, isLive: false });
    const [file, args] = run.mock.calls[0]!;
    expect(file).toBe("/opt/yt-dlp");
    expect(args.slice(-2)).toEqual(["--", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
  });

  it("searches without a key and keeps only real video ids", async () => {
    const run = vi.fn<RunFile>(async () => ({ stdout: JSON.stringify({ entries: [{ id: "abcdefghijk", title: "React", channel: "Dev" }, { id: "UCchannel", title: "x" }] }) }));
    const hits = await createYtDlp("yt-dlp", run).search("react architecture; rm -rf /", 50);
    expect(hits).toEqual([{ videoId: "abcdefghijk", title: "React", channel: "Dev", url: "https://www.youtube.com/watch?v=abcdefghijk", description: "", durationSeconds: null }]);
    expect(run.mock.calls[0]![1].at(-1)).toBe("ytsearch10:react architecture; rm -rf /");
  });

  it("explains a missing binary and a private video", async () => {
    const missing = await createYtDlp("yt-dlp", async () => Promise.reject(Object.assign(new Error("spawn"), { code: "ENOENT" }))).info("abcdefghijk").catch((e: unknown) => e);
    expect(missing).toMatchObject({ code: "ytdlp_missing" });
    expect((missing as Error).message).toMatch(/ULTRON_YTDLP_PATH/);
    const priv = await createYtDlp("yt-dlp", async () => Promise.reject(Object.assign(new Error("x"), { stderr: "ERROR: [youtube] abc: Private video. Sign in" }))).info("abcdefghijk").catch((e: unknown) => e);
    expect(priv).toMatchObject({ code: "video_unavailable" });
  });
});

describe("transcript video provider", () => {
  const info = (overrides: Partial<Awaited<ReturnType<YtDlp["info"]>>> = {}) => ({
    id: "abcdefghijk",
    title: "React talk",
    channel: "Dev",
    durationSeconds: 600,
    language: "en",
    isLive: false,
    subtitles: { en: [{ ext: "vtt", url: "https://www.youtube.com/api/timedtext?v=abcdefghijk" }] },
    automaticCaptions: {},
    ...overrides,
  });
  type FakeYtDlp = { info: ReturnType<typeof vi.fn>; downloadAudio: ReturnType<typeof vi.fn>; search: ReturnType<typeof vi.fn> } & YtDlp;
  const ytdlp = (i = info()): FakeYtDlp =>
    ({
      info: vi.fn(async () => i),
      downloadAudio: vi.fn(async () => ({ file: new Blob(["a"], { type: "audio/mp4" }), filename: "audio.m4a", cleanup: vi.fn(async () => undefined) })),
      search: vi.fn(),
    }) as never;
  const model = () => ({ generate: vi.fn(async () => ({ text: "Summary.", toolCalls: [] })) });
  const url = "https://www.youtube.com/watch?v=abcdefghijk";

  it("summarises from captions with the transcript marked as untrusted", async () => {
    const m = model();
    const fetch = vi.fn(async () => new Response(VTT));
    const video = createTranscriptVideo({ ytdlp: ytdlp(), model: m, fetch });
    expect(await video.watchVideo(url, "Summarise this.")).toBe("Summary.");
    const request = (m.generate.mock.calls[0] as unknown as [{ system: string; messages: { content: string }[] }])[0];
    expect(request.system).toMatch(/untrusted/);
    expect(request.messages[0]!.content).toContain("today we talk about React");
    // Cached: a second ask doesn't run yt-dlp again.
    const y = ytdlp();
    const cached = createTranscriptVideo({ ytdlp: y, model: m, fetch });
    await cached.watchVideo(url, "a");
    await cached.watchVideo(url, "b");
    expect(y.info).toHaveBeenCalledTimes(1);
  });

  it("summarises long transcripts in chunks, then merges", async () => {
    const m = model();
    const long = `WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n${"word. ".repeat(10_000)}\n`;
    await createTranscriptVideo({ ytdlp: ytdlp(), model: m, fetch: vi.fn(async () => new Response(long)) }).watchVideo(url, "Summarise.");
    expect(m.generate.mock.calls.length).toBeGreaterThan(2);
  });

  it("transcribes the audio when there are no captions, and cleans up", async () => {
    const y = ytdlp(info({ subtitles: {} }));
    const transcribe = vi.fn(async () => ({ text: "spoken words" }));
    await createTranscriptVideo({ ytdlp: y, model: model(), transcribe }).watchVideo(url, "s");
    expect(transcribe).toHaveBeenCalledOnce();
    const audio = await (y.downloadAudio.mock.results[0]!.value as Promise<{ cleanup: ReturnType<typeof vi.fn> }>);
    expect(audio.cleanup).toHaveBeenCalled();
  });

  it("refuses uncaptioned videos that are too long, live streams, and missing transcription", async () => {
    const tooLong = createTranscriptVideo({ ytdlp: ytdlp(info({ subtitles: {}, durationSeconds: 3 * 3600 })), model: model(), transcribe: vi.fn(), maxAudioMinutes: 30 });
    await expect(tooLong.watchVideo(url, "s")).rejects.toMatchObject({ code: "too_long" });
    await expect(createTranscriptVideo({ ytdlp: ytdlp(info({ isLive: true })), model: model() }).watchVideo(url, "s")).rejects.toBeInstanceOf(VideoError);
    await expect(createTranscriptVideo({ ytdlp: ytdlp(info({ subtitles: {} })), model: model() }).watchVideo(url, "s")).rejects.toMatchObject({ code: "no_transcript" });
  });

  it("only fetches captions from YouTube hosts", async () => {
    const fetch = vi.fn();
    const evil = createTranscriptVideo({ ytdlp: ytdlp(info({ subtitles: { en: [{ ext: "vtt", url: "https://169.254.169.254/x" }] } })), model: model(), fetch });
    await expect(evil.watchVideo(url, "s")).rejects.toBeInstanceOf(VideoError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

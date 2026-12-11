import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchUrl } from "@/server/integrations/youtube/client";

/** A failure with an owner-facing hint. */
export class VideoError extends Error {
  constructor(
    readonly code: "ytdlp_missing" | "video_unavailable" | "no_transcript" | "too_long" | "failed",
    readonly hint: string,
  ) {
    super(hint);
    this.name = "VideoError";
  }
}

export type RunFile = (file: string, args: string[], options: { timeout: number; maxBuffer: number }) => Promise<{ stdout: string }>;

const defaultRun: RunFile = (file, args, options) =>
  new Promise((resolve, reject) => {
    // execFile never starts a shell: every argument reaches yt-dlp as-is.
    execFile(file, args, { ...options, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr: String(stderr ?? "") }));
      else resolve({ stdout: String(stdout) });
    });
  });

export type CaptionTrack = { ext?: string; url?: string };

export type VideoInfo = {
  id: string;
  title: string;
  channel: string | null;
  durationSeconds: number | null;
  language: string | null;
  isLive: boolean;
  subtitles: Record<string, CaptionTrack[]>;
  automaticCaptions: Record<string, CaptionTrack[]>;
};

export type YtDlpSearchHit = { videoId: string; title: string; channel: string; url: string; description: string; durationSeconds: number | null };

export type YtDlp = {
  info(videoId: string): Promise<VideoInfo>;
  /** Downloads the audio track only into a temporary folder; the caller must call cleanup(). */
  downloadAudio(videoId: string): Promise<{ file: Blob; filename: string; cleanup: () => Promise<void> }>;
  search(query: string, max: number): Promise<YtDlpSearchHit[]>;
};

/** Turns a yt-dlp failure into a reason the owner can act on. */
export function ytdlpProblem(error: unknown, binary: string): VideoError {
  const code = (error as { code?: string })?.code;
  if (code === "ENOENT") return new VideoError("ytdlp_missing", `yt-dlp isn't installed (looked for "${binary}"). Install it (pip install -U yt-dlp, or brew install yt-dlp) or set ULTRON_YTDLP_PATH.`);
  const stderr = String((error as { stderr?: string })?.stderr ?? "");
  if (/private video|members-only|join this channel|sign in to confirm your age|age-restricted|inappropriate/i.test(stderr))
    return new VideoError("video_unavailable", "That video is private, members-only or age-restricted, so I can't read it.");
  if (/video unavailable|has been removed|does not exist/i.test(stderr)) return new VideoError("video_unavailable", "That video is unavailable.");
  if ((error as { killed?: boolean })?.killed) return new VideoError("failed", "yt-dlp took too long. Try again shortly.");
  return new VideoError("failed", "yt-dlp couldn't read that video. If this keeps happening, update it (pip install -U yt-dlp); YouTube changes often.");
}

export function createYtDlp(binary = "yt-dlp", run: RunFile = defaultRun): YtDlp {
  const exec = async (args: string[], timeout: number) => {
    try {
      return (await run(binary, args, { timeout, maxBuffer: 64 * 1024 * 1024 })).stdout;
    } catch (error) {
      throw ytdlpProblem(error, binary);
    }
  };

  return {
    async info(videoId) {
      // "--" ends options, so the URL can never be read as a flag.
      const stdout = await exec(["--dump-single-json", "--skip-download", "--no-warnings", "--no-playlist", "--", watchUrl(videoId)], 60_000);
      const raw = JSON.parse(stdout) as {
        id?: string;
        title?: string;
        channel?: string;
        uploader?: string;
        duration?: number;
        language?: string;
        is_live?: boolean;
        live_status?: string;
        subtitles?: Record<string, CaptionTrack[]>;
        automatic_captions?: Record<string, CaptionTrack[]>;
      };
      return {
        id: raw.id ?? videoId,
        title: raw.title ?? "",
        channel: raw.channel ?? raw.uploader ?? null,
        durationSeconds: typeof raw.duration === "number" ? raw.duration : null,
        language: raw.language ?? null,
        isLive: raw.is_live === true || raw.live_status === "is_live" || raw.live_status === "is_upcoming",
        subtitles: raw.subtitles ?? {},
        automaticCaptions: raw.automatic_captions ?? {},
      };
    },

    async downloadAudio(videoId) {
      const dir = await mkdtemp(join(tmpdir(), "ultron-audio-"));
      const cleanup = () => rm(dir, { recursive: true, force: true });
      try {
        await exec(["-f", "bestaudio[ext=m4a]/bestaudio", "--no-playlist", "--no-warnings", "-o", join(dir, "%(id)s.%(ext)s"), "--", watchUrl(videoId)], 15 * 60_000);
        const name = (await readdir(dir)).find((f) => !f.endsWith(".part"));
        if (!name) throw new VideoError("failed", "yt-dlp didn't produce an audio file.");
        const ext = name.split(".").pop() ?? "m4a";
        const type = ext === "webm" ? "audio/webm" : ext === "mp3" ? "audio/mpeg" : "audio/mp4";
        return { file: new Blob([await readFile(join(dir, name))], { type }), filename: `audio.${ext}`, cleanup };
      } catch (error) {
        await cleanup();
        throw error;
      }
    },

    async search(query, max) {
      const n = Math.min(Math.max(1, Math.floor(max)), 10);
      const stdout = await exec(["--flat-playlist", "--dump-single-json", "--no-warnings", "--", `ytsearch${n}:${query}`], 30_000);
      const raw = JSON.parse(stdout) as { entries?: { id?: string; title?: string; channel?: string; uploader?: string; description?: string | null; duration?: number }[] };
      return (raw.entries ?? [])
        .filter((e) => typeof e.id === "string" && /^[A-Za-z0-9_-]{11}$/.test(e.id))
        .map((e) => ({
          videoId: e.id!,
          title: e.title ?? "",
          channel: e.channel ?? e.uploader ?? "",
          url: watchUrl(e.id!),
          description: (e.description ?? "").slice(0, 300),
          durationSeconds: typeof e.duration === "number" ? e.duration : null,
        }));
    },
  };
}

/**
 * Picks the best caption track: manual before automatic; within each, the video's own language,
 * then English, then Hindi, then anything. Returns the VTT URL.
 */
export function pickCaptionTrack(info: Pick<VideoInfo, "language" | "subtitles" | "automaticCaptions">): { url: string; lang: string; automatic: boolean } | null {
  const prefs = [info.language, "en", "hi"].filter((l): l is string => !!l);
  for (const [tracks, automatic] of [
    [info.subtitles, false],
    [info.automaticCaptions, true],
  ] as const) {
    const langs = Object.keys(tracks).filter((l) => l !== "live_chat");
    // Automatic captions list every translation target; only the original ("-orig") or preferred ones are real.
    const ordered = [
      ...langs.filter((l) => l.endsWith("-orig")),
      ...prefs.flatMap((p) => langs.filter((l) => l === p || l.startsWith(`${p}-`))),
      ...(automatic ? [] : langs),
    ];
    for (const lang of ordered) {
      const vtt = tracks[lang]?.find((t) => t.ext === "vtt" && t.url);
      if (vtt?.url) return { url: vtt.url, lang, automatic };
    }
  }
  return null;
}


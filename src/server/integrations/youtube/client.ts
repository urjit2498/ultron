// YouTube Data API v3 (search and video details) with an API key. Read-only.

const BASE = "https://www.googleapis.com/youtube/v3";
const TIMEOUT_MS = 8000;

export type VideoSummary = {
  videoId: string;
  title: string;
  channel: string;
  publishedAt: string;
  url: string;
  /** Untrusted text written by the uploader. */
  description: string;
};

export type ChannelSummary = { channelId: string; title: string; url: string; description: string };

export type VideoDetails = VideoSummary & { durationSeconds: number | null; views: number | null };

export class YouTubeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string | null,
  ) {
    super(message);
    this.name = "YouTubeError";
  }
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Extracts the 11-character id from a YouTube URL (watch, youtu.be, shorts, embed, live) or a bare id. */
export function parseVideoId(input: string): string | null {
  const text = input.trim();
  if (VIDEO_ID.test(text)) return text;
  try {
    const url = new URL(text);
    const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "");
    if (host === "youtu.be") return VIDEO_ID.test(url.pathname.slice(1)) ? url.pathname.slice(1) : null;
    if (host !== "youtube.com" && host !== "youtube-nocookie.com") return null;
    const v = url.searchParams.get("v");
    if (v && VIDEO_ID.test(v)) return v;
    const match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export const watchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;

/** ISO 8601 duration (PT1H2M3S) to seconds. */
export function parseDuration(iso: string | undefined): number | null {
  const m = iso?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  const [, d = "0", h = "0", min = "0", s = "0"] = m;
  return Number(d) * 86400 + Number(h) * 3600 + Number(min) * 60 + Number(s);
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

export function createYouTubeClient(apiKey: string, fetchImpl: typeof fetch = fetch) {
  async function get<T>(path: string, params: Record<string, string>): Promise<T> {
    const response = await fetchImpl(`${BASE}/${path}?${new URLSearchParams({ ...params, key: apiKey })}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
      throw new YouTubeError(body?.error?.message ?? `YouTube request failed (${response.status})`, response.status, body?.error?.errors?.[0]?.reason ?? null);
    }
    return (await response.json()) as T;
  }

  type Snippet = { title?: string; channelTitle?: string; publishedAt?: string; description?: string };

  return {
    async searchVideos(query: string, max = 5): Promise<VideoSummary[]> {
      const body = await get<{ items?: { id?: { videoId?: string }; snippet?: Snippet }[] }>("search", { part: "snippet", type: "video", q: query, maxResults: String(max), safeSearch: "moderate" });
      return (body.items ?? [])
        .filter((i) => i.id?.videoId)
        .map((i) => ({
          videoId: i.id!.videoId!,
          title: decode(i.snippet?.title ?? ""),
          channel: decode(i.snippet?.channelTitle ?? ""),
          publishedAt: i.snippet?.publishedAt ?? "",
          url: watchUrl(i.id!.videoId!),
          description: decode(i.snippet?.description ?? "").slice(0, 300),
        }));
    },

    async searchChannels(query: string, max = 5): Promise<ChannelSummary[]> {
      const body = await get<{ items?: { id?: { channelId?: string }; snippet?: Snippet }[] }>("search", { part: "snippet", type: "channel", q: query, maxResults: String(max) });
      return (body.items ?? [])
        .filter((i) => i.id?.channelId)
        .map((i) => ({
          channelId: i.id!.channelId!,
          title: decode(i.snippet?.title ?? ""),
          url: `https://www.youtube.com/channel/${i.id!.channelId}`,
          description: decode(i.snippet?.description ?? "").slice(0, 300),
        }));
    },

    async video(videoId: string): Promise<VideoDetails | null> {
      const body = await get<{ items?: { id: string; snippet?: Snippet; contentDetails?: { duration?: string }; statistics?: { viewCount?: string } }[] }>("videos", {
        part: "snippet,contentDetails,statistics",
        id: videoId,
      });
      const v = body.items?.[0];
      if (!v) return null;
      return {
        videoId: v.id,
        title: v.snippet?.title ?? "",
        channel: v.snippet?.channelTitle ?? "",
        publishedAt: v.snippet?.publishedAt ?? "",
        url: watchUrl(v.id),
        description: (v.snippet?.description ?? "").slice(0, 500),
        durationSeconds: parseDuration(v.contentDetails?.duration),
        views: v.statistics?.viewCount ? Number(v.statistics.viewCount) : null,
      };
    },
  };
}

export type YouTubeClient = ReturnType<typeof createYouTubeClient>;

/** Owner-facing hint for a YouTube failure. */
export function youtubeProblem(error: unknown): { error: string; hint: string } {
  const reason = (error as { reason?: string })?.reason;
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") return { error: "youtube_quota", hint: "Today's YouTube API quota is used up. It resets at midnight Pacific time." };
  if (reason === "keyInvalid" || reason === "accessNotConfigured" || (error as { status?: number })?.status === 403)
    return { error: "youtube_key_problem", hint: "The YouTube API key was rejected. Check that YouTube Data API v3 is enabled for it." };
  return { error: "youtube_failed", hint: "YouTube didn't respond. Try again shortly." };
}

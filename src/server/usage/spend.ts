import type { ModelProvider } from "@/server/providers/types";

/** What the spend guard counts. Requests are a proxy for cost that works across models and tiers. */
export type Metric = "gemini_requests" | "tts_characters" | "stt_requests";

export type Limits = Record<Metric, number>;

/** Defaults sized for one person's heavy day; override with ULTRON_DAILY_* env vars. */
export const DEFAULT_LIMITS: Limits = { gemini_requests: 600, tts_characters: 40_000, stt_requests: 400 };

const LABELS: Record<Metric, string> = {
  gemini_requests: "AI model requests",
  tts_characters: "spoken characters",
  stt_requests: "voice transcriptions",
};

export class SpendLimitError extends Error {
  constructor(
    readonly metric: Metric,
    readonly limit: number,
  ) {
    super(`Today's limit for ${LABELS[metric]} (${limit}) is reached. It resets at midnight, or raise it in the server settings.`);
    this.name = "SpendLimitError";
  }
}

export interface UsageStore {
  /** Adds `amount` and returns the new total for (day, metric). */
  add(day: string, metric: Metric, amount: number): Promise<number>;
  totals(day: string): Promise<Partial<Record<Metric, number>>>;
}

export function readLimits(env: Record<string, string | undefined>): Limits {
  const pick = (name: string, fallback: number) => {
    const n = Number(env[name]);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  return {
    gemini_requests: pick("ULTRON_DAILY_GEMINI_REQUESTS", DEFAULT_LIMITS.gemini_requests),
    tts_characters: pick("ULTRON_DAILY_TTS_CHARACTERS", DEFAULT_LIMITS.tts_characters),
    stt_requests: pick("ULTRON_DAILY_STT_REQUESTS", DEFAULT_LIMITS.stt_requests),
  };
}

export function createSpendGuard({ store, limits, today }: { store: UsageStore; limits: Limits; today: () => string }) {
  return {
    limits,
    /**
     * Counts usage before the paid call is made. If this would pass the cap, the counter is
     * still incremented (so the attempt is visible) but the call is refused.
     */
    async reserve(metric: Metric, amount = 1): Promise<void> {
      const total = await store.add(today(), metric, amount);
      if (total > limits[metric]) throw new SpendLimitError(metric, limits[metric]);
    },
    async usage(): Promise<{ metric: Metric; label: string; used: number; limit: number }[]> {
      const totals = await store.totals(today());
      return (Object.keys(limits) as Metric[]).map((metric) => ({ metric, label: LABELS[metric], used: Math.min(totals[metric] ?? 0, limits[metric]), limit: limits[metric] }));
    },
  };
}

export type SpendGuard = ReturnType<typeof createSpendGuard>;

/** Wraps a provider so every model call is counted against the daily cap first. */
export function meteredProvider(provider: ModelProvider, guard: Pick<SpendGuard, "reserve">): ModelProvider {
  return {
    id: provider.id,
    async generate(request) {
      await guard.reserve("gemini_requests");
      return provider.generate(request);
    },
    async *stream(request) {
      await guard.reserve("gemini_requests");
      yield* provider.stream(request);
    },
    async embed(texts, purpose) {
      await guard.reserve("gemini_requests");
      return provider.embed(texts, purpose);
    },
    ...(provider.search
      ? {
          async search(query: string) {
            await guard.reserve("gemini_requests");
            return provider.search!(query);
          },
        }
      : {}),
    ...(provider.watchVideo
      ? {
          async watchVideo(url: string, prompt: string, signal?: AbortSignal) {
            await guard.reserve("gemini_requests");
            return provider.watchVideo!(url, prompt, signal);
          },
        }
      : {}),
  };
}

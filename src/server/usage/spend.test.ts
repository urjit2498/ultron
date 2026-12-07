import { describe, expect, it, vi } from "vitest";
import type { ModelProvider } from "@/server/providers/types";
import { createSpendGuard, DEFAULT_LIMITS, meteredProvider, readLimits, SpendLimitError, type Metric, type UsageStore } from "./spend";

function memoryUsage(): UsageStore & { data: Map<string, number> } {
  const data = new Map<string, number>();
  return {
    data,
    async add(day, metric, amount) {
      const key = `${day}:${metric}`;
      data.set(key, (data.get(key) ?? 0) + amount);
      return data.get(key)!;
    },
    async totals(day) {
      const out: Partial<Record<Metric, number>> = {};
      for (const [k, v] of data) if (k.startsWith(`${day}:`)) out[k.split(":")[1] as Metric] = v;
      return out;
    },
  };
}

describe("spend guard", () => {
  it("allows calls up to the daily cap and refuses the next", async () => {
    const guard = createSpendGuard({ store: memoryUsage(), limits: { ...DEFAULT_LIMITS, gemini_requests: 2 }, today: () => "2026-12-07" });
    await guard.reserve("gemini_requests");
    await guard.reserve("gemini_requests");
    await expect(guard.reserve("gemini_requests")).rejects.toBeInstanceOf(SpendLimitError);
  });

  it("counts characters for speech and resets with the day", async () => {
    let day = "2026-12-07";
    const guard = createSpendGuard({ store: memoryUsage(), limits: { ...DEFAULT_LIMITS, tts_characters: 100 }, today: () => day });
    await guard.reserve("tts_characters", 80);
    await expect(guard.reserve("tts_characters", 30)).rejects.toThrow(/spoken characters/);
    day = "2026-12-08";
    await expect(guard.reserve("tts_characters", 30)).resolves.toBeUndefined();
  });

  it("reports usage for Settings, capped at the limit", async () => {
    const guard = createSpendGuard({ store: memoryUsage(), limits: { gemini_requests: 1, tts_characters: 10, stt_requests: 5 }, today: () => "d" });
    await guard.reserve("stt_requests");
    await guard.reserve("gemini_requests");
    await guard.reserve("gemini_requests").catch(() => undefined);
    expect(await guard.usage()).toEqual([
      { metric: "gemini_requests", label: "AI model requests", used: 1, limit: 1 },
      { metric: "tts_characters", label: "spoken characters", used: 0, limit: 10 },
      { metric: "stt_requests", label: "voice transcriptions", used: 1, limit: 5 },
    ]);
  });

  it("reads limits from env, ignoring junk", () => {
    expect(readLimits({ ULTRON_DAILY_GEMINI_REQUESTS: "50", ULTRON_DAILY_TTS_CHARACTERS: "nope", ULTRON_DAILY_STT_REQUESTS: "-3" })).toEqual({
      gemini_requests: 50,
      tts_characters: DEFAULT_LIMITS.tts_characters,
      stt_requests: DEFAULT_LIMITS.stt_requests,
    });
  });
});

describe("metered provider", () => {
  it("reserves before every model call and never calls the model past the cap", async () => {
    const inner = {
      id: "gemini",
      generate: vi.fn(async () => ({ text: "ok", toolCalls: [] })),
      stream: vi.fn(async function* () {
        yield { type: "done" as const };
      }),
      embed: vi.fn(async () => [[1]]),
      watchVideo: vi.fn(async () => "summary"),
    } as unknown as ModelProvider;
    let allowed = 2;
    const reserve = vi.fn(async () => {
      if (allowed-- <= 0) throw new SpendLimitError("gemini_requests", 2);
    });
    const metered = meteredProvider(inner, { reserve });

    await metered.generate({ messages: [] });
    for await (const _ of metered.stream({ messages: [] })) void _;
    await expect(metered.embed(["x"])).rejects.toBeInstanceOf(SpendLimitError);
    expect(inner.embed).not.toHaveBeenCalled();
    expect(reserve).toHaveBeenCalledTimes(3);
    expect(metered.search).toBeUndefined(); // only wraps what the inner provider supports
    expect(metered.watchVideo).toBeDefined();
  });
});

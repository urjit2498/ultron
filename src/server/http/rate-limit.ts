// Sliding-window rate limiting in memory. ULTRON has one user, so a per-instance limit is enough to stop
// runaway loops and abuse of a stolen session; it is not a distributed quota (see spend guard for that).

export type RateLimit = { limit: number; windowMs: number };

export type RateDecision = { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number };

export function createRateLimiter(now: () => number = Date.now) {
  const hits = new Map<string, number[]>();

  return {
    check(key: string, { limit, windowMs }: RateLimit): RateDecision {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0]! + windowMs - t) / 1000)) };
      }
      recent.push(t);
      hits.set(key, recent);
      return { allowed: true, remaining: limit - recent.length };
    },
  };
}

/** Per-route limits, sized for one person's real use (sentence-by-sentence speech needs headroom). */
export const ROUTE_LIMITS = {
  chat: { limit: 30, windowMs: 60_000 },
  speak: { limit: 120, windowMs: 60_000 },
  transcribe: { limit: 40, windowMs: 60_000 },
  voices: { limit: 30, windowMs: 60_000 },
  memory: { limit: 90, windowMs: 60_000 },
  profile: { limit: 30, windowMs: 60_000 },
  approvals: { limit: 30, windowMs: 60_000 },
  connect: { limit: 10, windowMs: 60_000 },
  jobs: { limit: 6, windowMs: 60_000 },
  weather: { limit: 20, windowMs: 60_000 },
  skills: { limit: 60, windowMs: 60_000 },
  calendars: { limit: 30, windowMs: 60_000 },
} satisfies Record<string, RateLimit>;

export type RouteName = keyof typeof ROUTE_LIMITS;

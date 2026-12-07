import "server-only";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_TIME_ZONE, localDate } from "@/lib/time";
import { getDb } from "@/server/db/client";
import { usageDaily } from "@/server/db/schema";
import { createSpendGuard, readLimits, type Metric, type SpendGuard, type UsageStore } from "./spend";

const dbUsageStore: UsageStore = {
  async add(day, metric, amount) {
    const [row] = await getDb()
      .insert(usageDaily)
      .values({ day, metric, amount })
      .onConflictDoUpdate({ target: [usageDaily.day, usageDaily.metric], set: { amount: sql`${usageDaily.amount} + ${amount}` } })
      .returning({ amount: usageDaily.amount });
    return row?.amount ?? amount;
  },
  async totals(day) {
    const rows = await getDb().select({ metric: usageDaily.metric, amount: usageDaily.amount }).from(usageDaily).where(eq(usageDaily.day, day));
    return Object.fromEntries(rows.map((r) => [r.metric as Metric, r.amount]));
  },
};

let guard: SpendGuard | undefined;

/** Daily caps on paid APIs, counted per local day in the owner's time zone. */
export function getSpendGuard(): SpendGuard {
  guard ??= createSpendGuard({ store: dbUsageStore, limits: readLimits(process.env), today: () => localDate(new Date(), DEFAULT_TIME_ZONE) });
  return guard;
}

export { meteredProvider, SpendLimitError } from "./spend";

import "server-only";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { skills } from "@/server/db/schema";
import { getSetting, setSetting } from "@/server/settings/store";
import { STARTER_SKILLS } from "./starters";
import type { Skill, SkillSource } from "./types";

const columns = {
  id: skills.id,
  name: skills.name,
  description: skills.description,
  instructions: skills.instructions,
  triggers: skills.triggers,
  allowedTools: skills.allowedTools,
  enabled: skills.enabled,
  lastRunAt: skills.lastRunAt,
};

export type SkillInput = Omit<Skill, "id" | "lastRunAt">;

/** Adds the starter skills the first time skills are listed (never again, even if they're deleted). */
async function seedOnce(): Promise<void> {
  if (await getSetting("skills.seeded")) return;
  await getDb()
    .insert(skills)
    .values(STARTER_SKILLS.map((s) => ({ ...s, triggers: [...s.triggers], allowedTools: [...s.allowedTools] })))
    .onConflictDoNothing({ target: skills.name });
  await setSetting("skills.seeded", true);
}

export const dbSkillStore = {
  async list(): Promise<Skill[]> {
    await seedOnce().catch(() => undefined);
    return getDb().select(columns).from(skills).orderBy(asc(skills.name));
  },
  async get(id: string): Promise<Skill | null> {
    const [row] = await getDb().select(columns).from(skills).where(eq(skills.id, id)).limit(1);
    return row ?? null;
  },
  async create(input: SkillInput): Promise<Skill> {
    const [row] = await getDb().insert(skills).values(input).returning(columns);
    if (!row) throw new Error("Failed to save skill");
    return row;
  },
  async update(id: string, patch: Partial<SkillInput>): Promise<Skill | null> {
    const [row] = await getDb()
      .update(skills)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(skills.id, id))
      .returning(columns);
    return row ?? null;
  },
  async remove(id: string): Promise<boolean> {
    return (await getDb().delete(skills).where(eq(skills.id, id)).returning({ id: skills.id })).length > 0;
  },
  async markRun(id: string): Promise<void> {
    await getDb().update(skills).set({ lastRunAt: new Date() }).where(eq(skills.id, id));
  },
} satisfies SkillSource & Record<string, unknown>;

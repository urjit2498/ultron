import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { settings } from "@/server/db/schema";

// Every setting is declared here with its schema, so unknown keys or bad values can't be stored.
const profileField = z.string().trim().max(1000);

/** The owner's "Who I am" profile, pinned into every turn. */
export const profileSchema = z.object({
  name: z.string().trim().max(100).default(""),
  work: profileField.default(""),
  goals: profileField.default(""),
  preferences: profileField.default(""),
  routines: profileField.default(""),
});
export type Profile = z.infer<typeof profileSchema>;

const SETTINGS = {
  "voice.id": z.string().regex(/^[A-Za-z0-9]{10,40}$/, "Not a valid ElevenLabs voice id"),
  /** A voice on the local speech server, e.g. Kokoro's "bm_george". */
  "voice.local.id": z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/, "Not a valid voice id"),
  profile: profileSchema,
  "skills.seeded": z.boolean(),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]>;

export function parseSetting<K extends SettingKey>(key: K, value: unknown): SettingValue<K> {
  return SETTINGS[key].parse(value) as SettingValue<K>;
}

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K> | null> {
  const [row] = await getDb().select({ value: settings.value }).from(settings).where(eq(settings.key, key)).limit(1);
  if (!row) return null;
  const parsed = SETTINGS[key].safeParse(row.value);
  return parsed.success ? (parsed.data as SettingValue<K>) : null;
}

export async function setSetting<K extends SettingKey>(key: K, value: SettingValue<K>): Promise<void> {
  const valid = parseSetting(key, value);
  await getDb()
    .insert(settings)
    .values({ key, value: valid, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value: valid, updatedAt: new Date() } });
}

import "server-only";
import { asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { reports, savedVideos } from "@/server/db/schema";

export type ReportKind = "video_summary" | "daily_brief" | "end_of_day" | "custom";
export type Report = { id: string; kind: ReportKind; title: string; body: string; sourceUrl: string | null; createdAt: Date };
export type SavedVideo = { id: string; videoId: string; title: string; channel: string | null; collection: string; note: string | null; createdAt: Date };

export interface ReportStore {
  create(r: { kind: ReportKind; title: string; body: string; sourceUrl?: string | null }): Promise<Report>;
  list(limit?: number): Promise<Report[]>;
  get(id: string): Promise<Report | null>;
  remove(id: string): Promise<boolean>;
}

export interface VideoStore {
  save(v: { videoId: string; title: string; channel?: string | null; collection: string; note?: string | null }): Promise<{ video: SavedVideo; alreadySaved: boolean }>;
  list(collection?: string): Promise<SavedVideo[]>;
  remove(id: string): Promise<boolean>;
}

export const dbReportStore: ReportStore = {
  async create(r) {
    const [row] = await getDb().insert(reports).values({ ...r, sourceUrl: r.sourceUrl ?? null }).returning();
    if (!row) throw new Error("Failed to save report");
    return row;
  },
  async list(limit = 50) {
    return getDb().select().from(reports).orderBy(desc(reports.createdAt)).limit(limit);
  },
  async get(id) {
    const [row] = await getDb().select().from(reports).where(eq(reports.id, id)).limit(1);
    return row ?? null;
  },
  async remove(id) {
    return (await getDb().delete(reports).where(eq(reports.id, id)).returning({ id: reports.id })).length > 0;
  },
};

export const dbVideoStore: VideoStore = {
  async save(v) {
    const [row] = await getDb()
      .insert(savedVideos)
      .values({ ...v, channel: v.channel ?? null, note: v.note ?? null })
      .onConflictDoNothing({ target: [savedVideos.collection, savedVideos.videoId] })
      .returning();
    if (row) return { video: row, alreadySaved: false };
    const existing = (await getDb().select().from(savedVideos).where(eq(savedVideos.videoId, v.videoId))).find((x) => x.collection === v.collection);
    if (!existing) throw new Error("Failed to save video");
    return { video: existing, alreadySaved: true };
  },
  async list(collection) {
    const q = getDb().select().from(savedVideos);
    return (collection ? q.where(eq(savedVideos.collection, collection)) : q).orderBy(asc(savedVideos.collection), desc(savedVideos.createdAt));
  },
  async remove(id) {
    return (await getDb().delete(savedVideos).where(eq(savedVideos.id, id)).returning({ id: savedVideos.id })).length > 0;
  },
};

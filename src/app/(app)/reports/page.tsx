import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState, PageHeader } from "@/components/ui/EmptyState";
import { watchUrl } from "@/server/integrations/youtube/client";
import { getModelProvider } from "@/server/providers";
import { dbReportStore, dbVideoStore, getBriefingService, type Report, type SavedVideo } from "@/server/reports";
import { createToolRegistry } from "@/server/tools";

export const metadata = { title: "Reports · ULTRON" };

const KIND_LABEL: Record<Report["kind"], string> = { video_summary: "Video", daily_brief: "Morning brief", end_of_day: "End of day", custom: "Report" };
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

const ERRORS: Record<string, string> = {
  video: "Couldn't summarise that video. Check the link, or try again in a moment.",
  brief: "Couldn't prepare the report right now. Try again in a moment.",
};

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  let reports: Report[] = [];
  let videos: SavedVideo[] = [];
  let loadError = false;
  try {
    [reports, videos] = await Promise.all([dbReportStore.list(), dbVideoStore.list()]);
  } catch {
    loadError = true;
  }

  async function prepare(formData: FormData) {
    "use server";
    const kind = formData.get("kind") === "end_of_day" ? "end_of_day" : "daily_brief";
    let id: string;
    try {
      id = (await getBriefingService(getModelProvider()).generate(kind)).id;
    } catch {
      redirect("/reports?error=brief");
    }
    redirect(`/reports/${id}`);
  }

  async function summarise(formData: FormData) {
    "use server";
    const video = String(formData.get("video") ?? "").slice(0, 300);
    const provider = getModelProvider();
    const tool = createToolRegistry(provider).get("youtube_summarize");
    const parsed = tool?.schema.safeParse({ video });
    if (!tool || !parsed?.success) redirect("/reports?error=video");
    const result = (await tool.run(parsed.data, {})) as { reportId?: string };
    redirect(result.reportId ? `/reports/${result.reportId}` : "/reports?error=video");
  }

  const collections = Object.entries(Object.groupBy(videos, (v) => v.collection));

  return (
    <>
      <PageHeader title="Reports" subtitle="Briefings, video summaries and your saved videos" />
      <div className="mx-auto w-full max-w-3xl space-y-10 px-5 pb-16 md:px-10">
        {error && ERRORS[error] && (
          <p role="alert" className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
            {ERRORS[error]}
          </p>
        )}

        <section aria-labelledby="new" className="space-y-3">
          <h2 id="new" className="text-xs uppercase tracking-widest text-muted">
            New
          </h2>
          <div className="flex flex-wrap gap-2">
            <form action={prepare}>
              <input type="hidden" name="kind" value="daily_brief" />
              <button type="submit" className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white">
                Morning brief
              </button>
            </form>
            <form action={prepare}>
              <input type="hidden" name="kind" value="end_of_day" />
              <button type="submit" className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
                End-of-day report
              </button>
            </form>
          </div>
          <form action={summarise} className="flex gap-2">
            <label htmlFor="video-link" className="sr-only">
              YouTube link
            </label>
            <input
              id="video-link"
              name="video"
              required
              placeholder="Paste a YouTube link to summarise"
              className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted focus:border-accent/60 focus:outline-none"
            />
            <button type="submit" className="rounded-xl border border-border px-4 py-2 text-sm text-muted hover:text-text">
              Summarise
            </button>
          </form>
          <p className="text-xs text-muted">Morning brief runs daily at 7:00 and the end-of-day report at 21:00 (IST) once deployed.</p>
        </section>

        <section aria-labelledby="list">
          <h2 id="list" className="mb-3 text-xs uppercase tracking-widest text-muted">
            Saved reports · {reports.length}
          </h2>
          {loadError ? (
            <EmptyState title="Couldn't load reports" body="The database isn't reachable. Check Settings." milestone="Database unavailable" />
          ) : reports.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted">No reports yet. Ask ULTRON to brief you, or paste a video link above.</p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {reports.map((r) => (
                <li key={r.id}>
                  <Link href={`/reports/${r.id}`} className="flex items-center justify-between gap-4 p-4 hover:bg-surface-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{r.title}</p>
                      <p className="truncate text-xs text-muted">{r.body.slice(0, 120)}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[11px] uppercase tracking-widest text-accent-bright">{KIND_LABEL[r.kind]}</p>
                      <p className="text-xs text-muted">{when.format(r.createdAt)}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="saved">
          <h2 id="saved" className="mb-3 text-xs uppercase tracking-widest text-muted">
            Saved videos · {videos.length}
          </h2>
          {videos.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">Say “ULTRON, save this video to Watch later”.</p>
          ) : (
            <div className="space-y-4">
              {collections.map(([name, items]) => (
                <div key={name}>
                  <p className="mb-2 text-sm font-medium">{name}</p>
                  <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                    {(items ?? []).map((v) => (
                      <li key={v.id} className="p-4">
                        <a href={watchUrl(v.videoId)} target="_blank" rel="noreferrer noopener" className="text-sm hover:text-accent-bright">
                          {v.title}
                        </a>
                        <p className="text-xs text-muted">
                          {v.channel ?? "YouTube"}
                          {v.note ? ` · ${v.note}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

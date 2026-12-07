import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ReadAloud } from "@/components/reports/ReadAloud";
import { PageHeader } from "@/components/ui/EmptyState";
import { writeAudit } from "@/server/audit/log";
import { dbReportStore } from "@/server/reports";
import { getVoice } from "@/server/voice";

export const metadata = { title: "Report · ULTRON" };

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: "Asia/Kolkata" });

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const report = await dbReportStore.get(id.data);
  if (!report) notFound();

  let voiceEnabled = false;
  try {
    voiceEnabled = !("missing" in getVoice());
  } catch {
    voiceEnabled = false;
  }

  async function remove() {
    "use server";
    if (await dbReportStore.remove(id.data!)) await writeAudit({ actor: "owner", action: "report.delete", outcome: "success", summary: report!.title });
    redirect("/reports");
  }

  return (
    <>
      <PageHeader title={report.title} subtitle={when.format(report.createdAt)} />
      <article className="mx-auto w-full max-w-3xl space-y-6 px-5 pb-16 md:px-10">
        <div className="flex flex-wrap items-center gap-2">
          <ReadAloud text={report.body} voiceEnabled={voiceEnabled} />
          {report.sourceUrl && (
            <a href={report.sourceUrl} target="_blank" rel="noreferrer noopener" className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
              Open video
            </a>
          )}
          <form action={remove}>
            <button type="submit" className="rounded-full px-4 py-2 text-sm text-muted hover:text-accent-bright">
              Delete
            </button>
          </form>
        </div>
        <div className="space-y-3 rounded-2xl border border-border bg-surface p-5 text-[15px] leading-relaxed">
          {report.body.split(/\n{2,}/).map((block, i) => (
            <p key={i} className="whitespace-pre-wrap">
              {block}
            </p>
          ))}
        </div>
        <Link href="/reports" className="text-sm text-muted hover:text-text">
          ← All reports
        </Link>
      </article>
    </>
  );
}

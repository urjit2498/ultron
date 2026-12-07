import type { ReactNode } from "react";

export function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="px-5 pt-8 pb-4 md:px-10 md:pt-10">
      <h1 className="text-2xl font-medium tracking-tight">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
    </header>
  );
}

/** Honest empty state: says what the screen is for and when it arrives. */
export function EmptyState({ title, body, milestone, icon }: { title: string; body: string; milestone: string; icon?: ReactNode }) {
  return (
    <div className="mx-5 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-border px-6 py-16 text-center md:mx-10 md:mb-10">
      {icon && <div className="mb-4 text-muted">{icon}</div>}
      <h2 className="text-base font-medium">{title}</h2>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">{body}</p>
      <span className="mt-5 rounded-full border border-border px-3 py-1 text-[11px] uppercase tracking-widest text-muted">{milestone}</span>
    </div>
  );
}

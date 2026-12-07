import Link from "next/link";
import type { ReactNode } from "react";

/** A dashboard card: clear heading, at most a handful of items, and a "view all" link. */
export function Panel({ id, title, action, children, className = "" }: { id: string; title: string; action?: { href: string; label: string }; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={`panel flex min-w-0 flex-col rounded-2xl border border-border bg-surface/70 p-4 backdrop-blur ${className}`}>
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 id={id} className="text-[11px] font-medium uppercase tracking-[0.22em] text-muted">
          {title}
        </h2>
        {action && (
          <Link href={action.href} className="text-xs text-muted hover:text-text">
            {action.label} →
          </Link>
        )}
      </header>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

/** What to show when a panel has nothing yet, plus the action that fills it. */
export function PanelEmpty({ text, action }: { text: string; action?: { href: string; label: string } }) {
  return (
    <div className="flex h-full flex-col items-start justify-center gap-3 py-2">
      <p className="text-sm text-muted">{text}</p>
      {action && (
        <Link href={action.href} className="rounded-full border border-accent/50 px-3.5 py-1.5 text-xs text-text hover:bg-accent-soft">
          {action.label}
        </Link>
      )}
    </div>
  );
}

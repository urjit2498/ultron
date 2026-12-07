"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Orb } from "@/components/orb/Orb";
import { NAV_ITEMS } from "./nav-items";

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** Nav rail on tablet/desktop, bottom bar on phones. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-dvh">
      <nav aria-label="Primary" className="sticky top-0 hidden h-dvh w-20 shrink-0 flex-col items-center gap-2 border-r border-border bg-surface/60 py-6 md:flex">
        <Link href="/" aria-label="ULTRON home" className="mb-6">
          <Orb state="idle" size="sm" />
        </Link>
        {NAV_ITEMS.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`group flex w-16 flex-col items-center gap-1 rounded-xl py-2.5 text-[10px] tracking-wide transition-colors ${
                active ? "bg-accent-soft text-text" : "text-muted hover:bg-surface-2 hover:text-text"
              }`}
            >
              <span className={active ? "text-accent-bright" : ""}>{item.icon}</span>
              {item.label}
            </Link>
          );
        })}
      </nav>

      <main id="main" className="flex min-w-0 flex-1 flex-col pb-20 md:pb-0">
        {children}
      </main>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-7 border-t border-border bg-bg/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center gap-1 py-2.5 text-[10px] ${active ? "text-accent-bright" : "text-muted"}`}
            >
              {item.icon}
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

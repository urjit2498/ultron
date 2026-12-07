import type { ReactNode } from "react";

const icon = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden="true">
    {path}
  </svg>
);

export type NavItem = { href: string; label: string; icon: ReactNode };

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Home", icon: icon(<><circle cx="12" cy="12" r="3.5" /><circle cx="12" cy="12" r="8.5" opacity={0.5} /></>) },
  { href: "/calls", label: "Calls", icon: icon(<path d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />) },
  { href: "/meetings", label: "Meetings", icon: icon(<><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>) },
  { href: "/reports", label: "Reports", icon: icon(<><path d="M6 3h9l4 4v14H6z" /><path d="M9 13h7M9 17h5" /></>) },
  { href: "/skills", label: "Skills", icon: icon(<path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z" />) },
  { href: "/memory", label: "Memory", icon: icon(<path d="M12 4a5 5 0 0 0-5 5c-2 .5-3 2-3 4a4 4 0 0 0 4 4h1v3h6v-3h1a4 4 0 0 0 4-4c0-2-1-3.5-3-4a5 5 0 0 0-5-5" />) },
  { href: "/settings", label: "Settings", icon: icon(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>) },
];

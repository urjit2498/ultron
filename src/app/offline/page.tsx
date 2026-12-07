import { Orb } from "@/components/orb/Orb";

export const metadata = { title: "Offline · ULTRON" };
export const dynamic = "force-static";

/** Served by the service worker when there's no connection. Contains no personal data. */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <Orb state="error" size="md" />
      <div>
        <h1 className="text-lg font-medium">You&apos;re offline</h1>
        <p className="mt-1 max-w-xs text-sm text-muted">ULTRON needs a connection to think and speak. It will work again as soon as you&apos;re back online.</p>
      </div>
      {/* A full page load on purpose: the service worker retries the network. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
        Try again
      </a>
    </main>
  );
}

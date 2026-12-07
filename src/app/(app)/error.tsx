"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Orb } from "@/components/orb/Orb";

/** Shown when a screen fails to render; the shell and navigation stay usable. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("screen error", error.digest ?? error.name);
  }, [error]);

  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-20 text-center">
      <Orb state="error" size="md" />
      <div>
        <h1 className="text-lg font-medium">This screen hit a problem</h1>
        <p className="mt-1 text-sm text-muted">Nothing was lost. Try again, or go back to Home.{error.digest ? ` Reference: ${error.digest}` : ""}</p>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={reset} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white">
          Try again
        </button>
        <Link href="/" className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
          Home
        </Link>
      </div>
    </div>
  );
}

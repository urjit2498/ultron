import Link from "next/link";
import { Orb } from "@/components/orb/Orb";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <Orb state="idle" size="md" />
      <div>
        <h1 className="text-lg font-medium">Nothing here</h1>
        <p className="mt-1 text-sm text-muted">That page doesn&apos;t exist.</p>
      </div>
      <Link href="/" className="rounded-full border border-border px-4 py-2 text-sm text-muted hover:text-text">
        Back to ULTRON
      </Link>
    </main>
  );
}

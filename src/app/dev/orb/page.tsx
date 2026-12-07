import { notFound } from "next/navigation";
import { ORB_LABELS, Orb, type OrbState } from "@/components/orb/Orb";

export const metadata = { title: "Orb states · ULTRON (dev)" };

/** Design review page for the orb's six states. Development only: 404 in production builds. */
export default function OrbStatesPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const states = Object.keys(ORB_LABELS) as OrbState[];
  return (
    <main className="grid min-h-dvh grid-cols-2 gap-10 p-10 lg:grid-cols-3">
      {states.map((state) => (
        <div key={state} className="flex flex-col items-center gap-6 py-6">
          <Orb state={state} size="lg" />
          <p className="text-xs uppercase tracking-[0.3em] text-muted">{state}</p>
        </div>
      ))}
    </main>
  );
}

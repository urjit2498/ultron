export type OrbState = "idle" | "listening" | "thinking" | "speaking" | "awaiting-approval" | "error";

export const ORB_LABELS: Record<OrbState, string> = {
  idle: "Ready",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  "awaiting-approval": "Waiting for your approval",
  error: "Something went wrong",
};

const CORE: Record<OrbState, string> = {
  idle: "animate-orb-breathe from-accent/70 to-accent/20",
  listening: "animate-orb-pulse from-accent to-accent/40",
  thinking: "animate-orb-breathe from-accent/80 to-accent/30",
  speaking: "animate-orb-wave from-accent to-accent/50",
  "awaiting-approval": "animate-orb-pulse from-warn/90 to-warn/30",
  error: "from-accent/40 to-transparent",
};

const sizes = { sm: "size-10", md: "size-28", lg: "size-44 md:size-56" } as const;

/** The assistant's presence. Purely a function of state, so every state is testable. */
export function Orb({ state, size = "lg", showLabel = false }: { state: OrbState; size?: keyof typeof sizes; showLabel?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4">
      <div role="img" aria-label={`ULTRON: ${ORB_LABELS[state]}`} data-state={state} className={`relative ${sizes[size]}`}>
        <div className={`absolute inset-[-25%] rounded-full blur-3xl ${state === "error" ? "bg-accent/10" : state === "awaiting-approval" ? "bg-warn/15" : "bg-accent/20"}`} />
        {state === "thinking" && (
          <div className="absolute inset-[-6%] animate-orb-spin rounded-full border border-transparent border-t-accent/80 border-r-accent/30" />
        )}
        <div className={`absolute inset-0 rounded-full bg-radial-[at_35%_30%] ${CORE[state]} shadow-[inset_0_0_40px_rgba(0,0,0,0.6)]`} />
        <div className="absolute inset-[18%] rounded-full bg-radial-[at_40%_35%] from-white/25 via-transparent to-transparent" />
        {state === "error" && <div className="absolute inset-0 rounded-full border border-accent/60" />}
      </div>
      {showLabel && (
        <p className="text-xs uppercase tracking-[0.3em] text-muted" aria-live="polite">
          {ORB_LABELS[state]}
        </p>
      )}
    </div>
  );
}

import type { Ref } from "react";
import { ParticleOrb } from "./ParticleOrb";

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
  listening: "from-accent to-accent/40",
  thinking: "animate-orb-breathe from-accent/80 to-accent/30",
  speaking: "from-accent to-accent/50",
  "awaiting-approval": "animate-orb-pulse from-warn/90 to-warn/30",
  error: "from-accent/40 to-transparent",
};

const sizes = { sm: "size-10", md: "size-28", lg: "size-44 md:size-56", xl: "size-56 sm:size-64 md:size-72 xl:size-[24rem] 2xl:size-[28rem]" } as const;

/** States in which the orb follows live audio level (mic while listening, ULTRON's voice while speaking). */
const REACTIVE: OrbState[] = ["listening", "speaking"];

/**
 * The assistant's presence. Visuals are a function of `state`; while listening or speaking,
 * a voice engine writes the live audio level (0..1) to the `--orb-level` CSS variable on
 * the element behind `levelRef`, so the orb ripples without re-rendering React.
 */
export function Orb({
  state,
  size = "lg",
  showLabel = false,
  levelRef,
}: {
  state: OrbState;
  size?: keyof typeof sizes;
  showLabel?: boolean;
  levelRef?: Ref<HTMLDivElement>;
}) {
  const reactive = REACTIVE.includes(state);
  return (
    <div className="flex flex-col items-center gap-4">
      <div ref={levelRef} role="img" aria-label={`ULTRON: ${ORB_LABELS[state]}`} data-state={state} data-reactive={reactive || undefined} className={`orb relative ${sizes[size]}`}>
        <div className={`orb-glow absolute inset-[-25%] rounded-full blur-3xl ${state === "error" ? "bg-warn/10" : state === "awaiting-approval" ? "bg-warn/10" : "bg-accent/20"}`} />
        {/* CSS orb: shown until (or instead of) the WebGL particle sphere. */}
        <div className="orb-css absolute inset-0">
        {state === "listening" && (
          <>
            <div className="orb-ripple absolute inset-0 rounded-full border border-accent/50" />
            <div className="orb-ripple orb-ripple-2 absolute inset-0 rounded-full border border-accent/30" />
          </>
        )}
        {state === "thinking" && (
          <div className="absolute inset-[-6%] animate-orb-spin rounded-full border border-transparent border-t-accent/80 border-r-accent/30" />
        )}
        <div className={`orb-core absolute inset-0 rounded-full bg-radial-[at_35%_30%] ${CORE[state]} shadow-[inset_0_0_40px_rgba(0,0,0,0.6)]`} />
        <div className="absolute inset-[18%] rounded-full bg-radial-[at_40%_35%] from-white/25 via-transparent to-transparent" />
        {state === "error" && <div className="absolute inset-0 rounded-full border border-accent/60" />}
        </div>
        {size !== "sm" && <ParticleOrb state={state} size={size} />}
      </div>
      {showLabel && (
        <p className="text-xs uppercase tracking-[0.3em] text-muted" aria-live="polite">
          {ORB_LABELS[state]}
        </p>
      )}
    </div>
  );
}

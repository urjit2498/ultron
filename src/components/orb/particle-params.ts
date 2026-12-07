import type { OrbState } from "./Orb";

/** Shader inputs for each assistant state. The renderer eases between them, so changes never jump. */
export type OrbParams = {
  /** Overall size change: negative pulls particles inward. */
  expand: number;
  /** How strongly 3D noise churns the cloud. */
  churn: number;
  /** Extra rotation of inner particles (thinking swirls inward). */
  swirl: number;
  /** Animation speed. */
  speed: number;
  /** Overall brightness. */
  intensity: number;
  /** How much the live audio level (mic or voice) moves the cloud. */
  levelGain: number;
  /** Breathing amplitude and rate (Hz). */
  breathe: number;
  breatheHz: number;
  /** 0 = ULTRON red, 1 = amber (errors). */
  amber: number;
  /** Random brightness flicker (errors). */
  flicker: number;
};

export const ORB_PARAMS: Record<OrbState, OrbParams> = {
  idle: { expand: 0, churn: 0.55, swirl: 0.15, speed: 0.3, intensity: 0.72, levelGain: 0, breathe: 0.035, breatheHz: 0.16, amber: 0, flicker: 0 },
  listening: { expand: 0.06, churn: 0.85, swirl: 0.2, speed: 0.45, intensity: 0.95, levelGain: 0.55, breathe: 0.01, breatheHz: 0.3, amber: 0, flicker: 0 },
  thinking: { expand: -0.14, churn: 1.0, swirl: 1.1, speed: 0.85, intensity: 0.85, levelGain: 0, breathe: 0.02, breatheHz: 0.6, amber: 0, flicker: 0 },
  speaking: { expand: 0.03, churn: 0.75, swirl: 0.3, speed: 0.5, intensity: 1, levelGain: 0.75, breathe: 0, breatheHz: 0.3, amber: 0, flicker: 0 },
  "awaiting-approval": { expand: -0.02, churn: 0.4, swirl: 0.1, speed: 0.2, intensity: 0.45, levelGain: 0, breathe: 0.07, breatheHz: 0.45, amber: 0.25, flicker: 0 },
  error: { expand: -0.05, churn: 0.5, swirl: 0.05, speed: 0.25, intensity: 0.6, levelGain: 0, breathe: 0.02, breatheHz: 0.2, amber: 1, flicker: 0.35 },
};

/** Eases `current` toward `target` in place; `k` is the per-frame fraction (frame-rate aware). */
export function easeParams(current: OrbParams, target: OrbParams, dtSeconds: number, rate = 3): OrbParams {
  const k = 1 - Math.exp(-rate * dtSeconds);
  for (const key of Object.keys(target) as (keyof OrbParams)[]) current[key] += (target[key] - current[key]) * k;
  return current;
}

/**
 * Particle budget: fewer on phones and low-core devices so a frame stays well under 5 ms. Kept low enough
 * that individual dots stay visible — more points blur into a solid disc.
 */
export function particleCount({ width, cores, size }: { width: number; cores: number; size: "md" | "lg" | "xl" }): number {
  const base = width < 768 || cores <= 4 ? 5000 : 14000;
  return size === "md" ? Math.round(base * 0.45) : base;
}

/**
 * Points on and inside a unit sphere, biased toward the surface (so the outline reads clearly) with a
 * dense core. Deterministic for a given seed so tests and screenshots are stable.
 */
export function sampleSphere(count: number, seed = 1): Float32Array {
  let s = seed >>> 0 || 1;
  const rand = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
  const out = new Float32Array(count * 4); // x, y, z, per-particle random
  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const ring = Math.sqrt(1 - u * u);
    // ~50% near the surface, ~28% throughout, ~22% in the hot core.
    const pick = rand();
    const r = pick < 0.5 ? 0.74 + rand() * 0.32 : pick < 0.78 ? Math.cbrt(rand()) * 0.8 : rand() * rand() * 0.42;
    out[i * 4] = ring * Math.cos(theta) * r;
    out[i * 4 + 1] = u * r;
    out[i * 4 + 2] = ring * Math.sin(theta) * r;
    out[i * 4 + 3] = rand();
  }
  return out;
}

/** Thin curved strands that start on the surface and drift outward; drawn as line segments. */
export function sampleFilaments(strands: number, segments: number, seed = 7): Float32Array {
  let s = seed >>> 0 || 7;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out = new Float32Array(strands * segments * 2 * 4);
  let o = 0;
  for (let k = 0; k < strands; k++) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const ring = Math.sqrt(1 - u * u);
    let p = [ring * Math.cos(theta), u, ring * Math.sin(theta)];
    // A tangent direction to curl along.
    const t = [-p[2]!, rand() - 0.5, p[0]!];
    const rnd = rand();
    const points: number[][] = [];
    for (let i = 0; i <= segments; i++) {
      const f = i / segments;
      const radius = 0.9 + f * 0.28;
      const q = [p[0]! + t[0]! * f * 0.5, p[1]! + t[1]! * f * 0.5, p[2]! + t[2]! * f * 0.5];
      const len = Math.hypot(q[0]!, q[1]!, q[2]!) || 1;
      points.push([(q[0]! / len) * radius, (q[1]! / len) * radius, (q[2]! / len) * radius]);
    }
    p = points[0]!;
    for (let i = 0; i < segments; i++) {
      for (const pt of [points[i]!, points[i + 1]!]) {
        out[o++] = pt[0]!;
        out[o++] = pt[1]!;
        out[o++] = pt[2]!;
        out[o++] = rnd + i / segments; // fades along the strand
      }
    }
  }
  return out;
}

import { describe, expect, it } from "vitest";
import { ORB_LABELS, type OrbState } from "./Orb";
import { easeParams, ORB_PARAMS, particleCount, sampleFilaments, sampleSphere } from "./particle-params";

const STATES = Object.keys(ORB_LABELS) as OrbState[];

describe("orb state parameters", () => {
  it("define every state", () => {
    expect(Object.keys(ORB_PARAMS).sort()).toEqual([...STATES].sort());
  });

  it("make each state distinct in the ways the design asks for", () => {
    const p = ORB_PARAMS;
    expect(p.listening.levelGain).toBeGreaterThan(0); // ripples with the mic
    expect(p.speaking.levelGain).toBeGreaterThan(p.listening.levelGain); // pulses with the voice
    expect(p.idle.levelGain).toBe(0);
    expect(p.thinking.swirl).toBeGreaterThan(p.idle.swirl * 5); // swirls inward (1.1 vs 0.15)
    expect(p.thinking.expand).toBeLessThan(0);
    expect(p["awaiting-approval"].intensity).toBeLessThan(p.idle.intensity); // dims
    expect(p["awaiting-approval"].breathe).toBeGreaterThan(p.idle.breathe); // slow steady pulse
    expect(p.error.amber).toBe(1); // amber, not red
    expect(p.error.flicker).toBeGreaterThan(0);
    for (const s of STATES) expect(p[s].amber === 1 ? s : "red").not.toBe("listening");
  });

  it("ease smoothly toward a new state and converge", () => {
    const current = { ...ORB_PARAMS.idle };
    easeParams(current, ORB_PARAMS.thinking, 1 / 60);
    expect(current.swirl).toBeGreaterThan(ORB_PARAMS.idle.swirl);
    expect(current.swirl).toBeLessThan(ORB_PARAMS.thinking.swirl);
    for (let i = 0; i < 600; i++) easeParams(current, ORB_PARAMS.thinking, 1 / 60);
    expect(current.swirl).toBeCloseTo(ORB_PARAMS.thinking.swirl, 3);
  });
});

describe("particle budget", () => {
  it("caps particles on phones and low-core devices", () => {
    expect(particleCount({ width: 1440, cores: 8, size: "xl" })).toBe(14000);
    expect(particleCount({ width: 390, cores: 8, size: "xl" })).toBe(5000);
    expect(particleCount({ width: 1440, cores: 4, size: "xl" })).toBe(5000);
    expect(particleCount({ width: 1440, cores: 8, size: "md" })).toBeLessThan(14000);
  });
});

describe("geometry", () => {
  it("samples points inside a slightly-over-unit sphere, deterministically", () => {
    const a = sampleSphere(2000, 42);
    expect(a).toEqual(sampleSphere(2000, 42));
    let maxR = 0;
    let core = 0;
    for (let i = 0; i < 2000; i++) {
      const r = Math.hypot(a[i * 4]!, a[i * 4 + 1]!, a[i * 4 + 2]!);
      maxR = Math.max(maxR, r);
      if (r < 0.42) core++;
      expect(a[i * 4 + 3]).toBeGreaterThanOrEqual(0);
      expect(a[i * 4 + 3]).toBeLessThan(1);
    }
    expect(maxR).toBeLessThanOrEqual(1.07);
    expect(core / 2000).toBeGreaterThan(0.15); // a dense hot core
  });

  it("builds filament line pairs starting near the surface and drifting outward", () => {
    const strands = 10;
    const segments = 8;
    const f = sampleFilaments(strands, segments);
    expect(f.length).toBe(strands * segments * 2 * 4);
    const r = (i: number) => Math.hypot(f[i * 4]!, f[i * 4 + 1]!, f[i * 4 + 2]!);
    expect(r(0)).toBeCloseTo(0.9, 1);
    expect(r(segments * 2 - 1)).toBeGreaterThan(r(0));
  });
});

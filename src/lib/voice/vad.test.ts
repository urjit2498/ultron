import { describe, expect, it } from "vitest";
import { BargeInDetector, VoiceActivityDetector } from "./vad";

/** Feeds `ms` of a constant level at ~60 fps and returns the events seen. */
function feed(vad: VoiceActivityDetector, level: number, from: number, ms: number) {
  const events: string[] = [];
  for (let t = from; t < from + ms; t += 16) {
    const e = vad.update(level, t);
    if (e) events.push(e);
  }
  return events;
}

describe("VoiceActivityDetector", () => {
  it("detects an utterance and ends it after about a second of silence", () => {
    const vad = new VoiceActivityDetector();
    vad.reset(0);
    expect(feed(vad, 0.01, 0, 500)).toEqual([]);
    expect(feed(vad, 0.5, 500, 1200)).toEqual(["speech-start"]);
    expect(feed(vad, 0.01, 1700, 800)).toEqual([]); // natural pause, not the end
    expect(feed(vad, 0.01, 2500, 400)).toEqual(["speech-end"]);
  });

  it("ignores short clicks", () => {
    const vad = new VoiceActivityDetector();
    vad.reset(0);
    expect(feed(vad, 0.6, 0, 100)).toEqual([]);
    expect(feed(vad, 0.01, 100, 2000)).toEqual([]);
  });

  it("times out when nobody speaks", () => {
    const vad = new VoiceActivityDetector({ endSilenceMs: 1000, minSpeechMs: 250, idleTimeoutMs: 3000, minThreshold: 0.08 });
    vad.reset(0);
    expect(feed(vad, 0.01, 0, 3100)).toContain("idle-timeout");
  });

  it("adapts to steady background noise", () => {
    const vad = new VoiceActivityDetector();
    vad.reset(0);
    feed(vad, 0.06, 0, 5000); // fan noise just under the starting threshold
    const raised = vad.threshold;
    expect(raised).toBeGreaterThan(0.15);
    expect(feed(vad, 0.6, 5000, 600)).toEqual(["speech-start"]);
  });
});

describe("BargeInDetector", () => {
  it("fires only on sustained loud speech", () => {
    const b = new BargeInDetector(0.22, 300);
    expect(b.update(0.5, 0)).toBe(false);
    expect(b.update(0.5, 200)).toBe(false);
    expect(b.update(0.5, 320)).toBe(true);
  });

  it("resets on quiet frames, so echo spikes don't interrupt", () => {
    const b = new BargeInDetector(0.22, 300);
    b.update(0.5, 0);
    b.update(0.1, 150);
    expect(b.update(0.5, 320)).toBe(false);
  });
});

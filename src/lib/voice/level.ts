/**
 * Loudness of one analyser frame (byte time-domain data, silence = 128) as 0..1.
 * RMS is scaled so normal speech lands around 0.3–0.8 rather than hugging zero.
 */
export function levelFromTimeDomain(samples: Uint8Array, gain = 4): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) {
    const v = (s - 128) / 128;
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * gain);
}

/** Fast attack, slow release, so the orb follows speech without flickering. */
export function smoothLevel(previous: number, next: number, attack = 0.6, release = 0.12): number {
  const k = next > previous ? attack : release;
  return previous + (next - previous) * k;
}

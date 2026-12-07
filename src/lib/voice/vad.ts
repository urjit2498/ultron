// Energy-based voice activity detection over the smoothed mic level (0..1), sampled every frame.

export type VadOptions = {
  /** Silence after speech that ends an utterance. */
  endSilenceMs: number;
  /** Speech shorter than this is treated as a click or bump, not an utterance. */
  minSpeechMs: number;
  /** No speech at all for this long ends the session. */
  idleTimeoutMs: number;
  /** Floor for the speech threshold, so a silent room doesn't make it hypersensitive. */
  minThreshold: number;
};

export const DEFAULT_VAD: VadOptions = { endSilenceMs: 1000, minSpeechMs: 250, idleTimeoutMs: 20_000, minThreshold: 0.08 };

export type VadEvent = "speech-start" | "speech-end" | "idle-timeout" | null;

/**
 * Tracks one listening window. Adapts to background noise: the threshold sits a margin above
 * a slowly-updated noise floor measured while nobody is speaking.
 */
export class VoiceActivityDetector {
  private noiseFloor = 0.02;
  private speaking = false;
  private speechStartedAt = 0;
  private lastVoiceAt = 0;
  private windowStartedAt = 0;
  private heardSpeech = false;

  constructor(private readonly options: VadOptions = DEFAULT_VAD) {}

  reset(now: number) {
    this.speaking = false;
    this.heardSpeech = false;
    this.windowStartedAt = now;
    this.lastVoiceAt = now;
  }

  get threshold(): number {
    return Math.max(this.options.minThreshold, this.noiseFloor * 2.5 + 0.03);
  }

  /** Feed one level sample; returns an event when the state changes. */
  update(level: number, now: number): VadEvent {
    const loud = level > this.threshold;
    if (!loud && !this.speaking) this.noiseFloor += (Math.min(level, 0.3) - this.noiseFloor) * 0.02;

    if (loud) {
      this.lastVoiceAt = now;
      if (!this.speaking) {
        this.speaking = true;
        this.speechStartedAt = now;
      }
      if (!this.heardSpeech && now - this.speechStartedAt >= this.options.minSpeechMs) {
        this.heardSpeech = true;
        return "speech-start";
      }
      return null;
    }

    if (this.speaking && now - this.lastVoiceAt >= this.options.endSilenceMs) {
      this.speaking = false;
      if (this.heardSpeech) return "speech-end";
    }
    if (!this.heardSpeech && now - this.windowStartedAt >= this.options.idleTimeoutMs) return "idle-timeout";
    return null;
  }
}

/** Detects the owner talking over ULTRON. Needs sustained loudness well above the echo-cancelled residue. */
export class BargeInDetector {
  private loudSince: number | null = null;

  constructor(
    private readonly threshold = 0.22,
    private readonly holdMs = 300,
  ) {}

  reset() {
    this.loudSince = null;
  }

  update(level: number, now: number): boolean {
    if (level < this.threshold) {
      this.loudSince = null;
      return false;
    }
    this.loudSince ??= now;
    return now - this.loudSince >= this.holdMs;
  }
}

"use client";

import { levelFromTimeDomain, smoothLevel } from "@/lib/voice/level";

const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export type VoiceEngineEvents = {
  /** True while ULTRON's audio is playing. */
  onSpeakingChange(speaking: boolean): void;
  /** Called every animation frame while the mic is open, with the smoothed mic level (0..1). */
  onMicFrame(level: number, now: number): void;
  onError(message: string): void;
};

/**
 * Browser-side voice for a hands-free session: an open microphone (echo-cancelled so ULTRON
 * doesn't hear itself), per-utterance recordings, sequential playback of spoken chunks, and a
 * live level written straight to the orb's `--orb-level` CSS variable (no React render per frame).
 * The ElevenLabs key never reaches here: audio comes from /api/voice/*.
 */
export class VoiceEngine {
  private ctx: AudioContext | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private outAnalyser: AnalyserNode | null = null;
  private micData = new Uint8Array(1024);
  private outData = new Uint8Array(1024);
  private micLevel = 0;
  private outLevel = 0;
  private frame = 0;
  private levelTarget: HTMLElement | null = null;

  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];

  private queue: Promise<Blob | null>[] = [];
  private playing = false;
  private current: HTMLAudioElement | null = null;
  private speakAbort = new AbortController();
  private drainWaiters: (() => void)[] = [];

  constructor(private readonly events: VoiceEngineEvents) {}

  static supported(): boolean {
    return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
  }

  setLevelTarget(el: HTMLElement | null) {
    this.levelTarget = el;
  }

  get micOpen(): boolean {
    return this.stream !== null;
  }

  // ---- Microphone ------------------------------------------------------

  async openMic(): Promise<void> {
    if (this.stream) return;
    const ctx = this.audioContext();
    if (ctx.state === "suspended") await ctx.resume();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(this.stream).connect(analyser);
    this.micAnalyser = analyser;
    this.startLoop();
  }

  closeMic() {
    this.discardClip();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.micAnalyser = null;
    this.micLevel = 0;
    if (!this.playing) this.stopLoop();
  }

  /** Starts recording one utterance on the open mic. */
  startClip() {
    if (!this.stream || this.recorder) return;
    const mimeType = RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.chunks = [];
    recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    recorder.start(250);
    this.recorder = recorder;
  }

  /** Finishes the current utterance and returns it (null if nothing was captured). */
  stopClip(): Promise<Blob | null> {
    const recorder = this.recorder;
    this.recorder = null;
    if (!recorder || recorder.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      recorder.onstop = () => resolve(this.chunks.length ? new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" }) : null);
      recorder.stop();
    });
  }

  discardClip() {
    const recorder = this.recorder;
    this.recorder = null;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }
  }

  // ---- Speaking --------------------------------------------------------

  /** Queues a chunk of text to be spoken. Audio is fetched ahead while earlier chunks play. */
  speak(text: string) {
    const signal = this.speakAbort.signal;
    this.queue.push(
      fetch("/api/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal })
        .then(async (r) => {
          if (r.ok) return r.blob();
          const body = (await r.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? "Couldn't speak the reply.");
        })
        .catch((error: unknown) => {
          if (!signal.aborted) this.events.onError(error instanceof Error ? error.message : "Couldn't speak the reply.");
          return null;
        }),
    );
    if (!this.playing) void this.playNext();
  }

  /** Resolves once everything queued so far has been spoken (or interrupted). */
  whenDrained(): Promise<void> {
    if (!this.playing && this.queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.drainWaiters.push(resolve));
  }

  /** Stops speech immediately and drops anything queued. */
  interrupt() {
    this.speakAbort.abort();
    this.speakAbort = new AbortController();
    this.queue = [];
    if (this.current) {
      this.current.pause();
      URL.revokeObjectURL(this.current.src);
      this.current = null;
    }
    this.finishPlayback();
  }

  private async playNext(): Promise<void> {
    const next = this.queue.shift();
    if (!next) return this.finishPlayback();
    if (!this.playing) {
      this.playing = true;
      this.events.onSpeakingChange(true);
      this.startLoop();
    }
    const blob = await next;
    if (!this.playing) return;
    if (!blob) return this.playNext();

    const ctx = this.audioContext();
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    const audio = new Audio(URL.createObjectURL(blob));
    this.current = audio;
    const source = ctx.createMediaElementSource(audio);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    analyser.connect(ctx.destination);
    this.outAnalyser = analyser;
    audio.onended = audio.onerror = () => {
      URL.revokeObjectURL(audio.src);
      source.disconnect();
      if (this.current === audio) {
        this.current = null;
        void this.playNext();
      }
    };
    try {
      await audio.play();
    } catch {
      this.events.onError("The browser blocked audio playback. Tap the orb and try again.");
      this.interrupt();
    }
  }

  private finishPlayback() {
    this.outAnalyser = null;
    this.outLevel = 0;
    if (this.playing) {
      this.playing = false;
      this.events.onSpeakingChange(false);
    }
    if (!this.stream) this.stopLoop();
    const waiters = this.drainWaiters;
    this.drainWaiters = [];
    waiters.forEach((w) => w());
  }

  // ---- Level loop ------------------------------------------------------

  private audioContext(): AudioContext {
    this.ctx ??= new AudioContext();
    return this.ctx;
  }

  private startLoop() {
    if (this.frame) return;
    const tick = () => {
      const now = performance.now();
      if (this.micAnalyser) {
        this.micAnalyser.getByteTimeDomainData(this.micData);
        this.micLevel = smoothLevel(this.micLevel, levelFromTimeDomain(this.micData));
      }
      if (this.outAnalyser) {
        this.outAnalyser.getByteTimeDomainData(this.outData);
        this.outLevel = smoothLevel(this.outLevel, levelFromTimeDomain(this.outData));
      }
      // The orb follows ULTRON's voice while it speaks, otherwise the owner's mic.
      const shown = this.playing ? this.outLevel : this.micLevel;
      this.levelTarget?.style.setProperty("--orb-level", shown.toFixed(3));
      if (this.micAnalyser) this.events.onMicFrame(this.micLevel, now);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private stopLoop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.levelTarget?.style.setProperty("--orb-level", "0");
  }

  dispose() {
    this.interrupt();
    this.closeMic();
    this.stopLoop();
    void this.ctx?.close();
    this.ctx = null;
  }
}

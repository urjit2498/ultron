"use client";

import { levelFromTimeDomain, smoothLevel } from "@/lib/voice/level";

const MAX_RECORDING_MS = 60_000;
const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export type VoiceEngineEvents = {
  /** True while ULTRON's audio is playing. */
  onSpeakingChange(speaking: boolean): void;
  /** Recording hit the length limit and stopped itself. */
  onAutoStop(): void;
  onError(message: string): void;
};

/**
 * Browser-side voice: microphone capture, sequential playback of spoken chunks, and a
 * live level written straight to the orb's CSS variable (no React re-render per frame).
 * The ElevenLabs key never reaches here: audio comes from /api/voice/*.
 */
export class VoiceEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private frame = 0;
  private level = 0;
  private levelTarget: HTMLElement | null = null;

  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private autoStop: ReturnType<typeof setTimeout> | null = null;

  private queue: Promise<Blob | null>[] = [];
  private playing = false;
  private current: HTMLAudioElement | null = null;
  private speakAbort = new AbortController();
  private onDrained: (() => void) | null = null;

  constructor(private readonly events: VoiceEngineEvents) {}

  static supported(): boolean {
    return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
  }

  setLevelTarget(el: HTMLElement | null) {
    this.levelTarget = el;
  }

  // ---- Recording -------------------------------------------------------

  async startRecording(): Promise<void> {
    const ctx = this.audioContext();
    if (ctx.state === "suspended") await ctx.resume();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const mimeType = RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.chunks = [];
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.recorder.start(250);
    this.meter(ctx.createMediaStreamSource(this.stream));
    this.autoStop = setTimeout(() => this.events.onAutoStop(), MAX_RECORDING_MS);
  }

  /** Stops recording and returns the clip (null if nothing was captured). */
  stopRecording(): Promise<Blob | null> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === "inactive") {
      this.releaseMic();
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = this.chunks.length ? new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" }) : null;
        this.releaseMic();
        resolve(blob);
      };
      recorder.stop();
    });
  }

  cancelRecording() {
    if (this.recorder && this.recorder.state !== "inactive") {
      this.recorder.onstop = null;
      this.recorder.stop();
    }
    this.releaseMic();
  }

  private releaseMic() {
    if (this.autoStop) clearTimeout(this.autoStop);
    this.autoStop = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.stopMeter();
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
    return new Promise((resolve) => {
      const previous = this.onDrained;
      this.onDrained = () => {
        previous?.();
        resolve();
      };
    });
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
    }
    const blob = await next;
    if (!blob || !this.playing) return this.playing ? this.playNext() : undefined;

    const ctx = this.audioContext();
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    const audio = new Audio(URL.createObjectURL(blob));
    this.current = audio;
    const source = ctx.createMediaElementSource(audio);
    this.meter(source, true);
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
    this.stopMeter();
    if (this.playing) {
      this.playing = false;
      this.events.onSpeakingChange(false);
    }
    const done = this.onDrained;
    this.onDrained = null;
    done?.();
  }

  // ---- Level meter -----------------------------------------------------

  private audioContext(): AudioContext {
    this.ctx ??= new AudioContext();
    return this.ctx;
  }

  private meter(source: AudioNode, audible = false) {
    const ctx = this.audioContext();
    this.analyser?.disconnect();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    if (audible) analyser.connect(ctx.destination);
    this.analyser = analyser;
    const data = new Uint8Array(analyser.fftSize);
    cancelAnimationFrame(this.frame);
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      this.level = smoothLevel(this.level, levelFromTimeDomain(data));
      this.levelTarget?.style.setProperty("--orb-level", this.level.toFixed(3));
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  private stopMeter() {
    cancelAnimationFrame(this.frame);
    this.level = 0;
    this.levelTarget?.style.setProperty("--orb-level", "0");
  }

  dispose() {
    this.interrupt();
    this.cancelRecording();
    void this.ctx?.close();
    this.ctx = null;
  }
}

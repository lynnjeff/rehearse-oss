"use client";

import { estimatePitchHz, rms, steadiness } from "@/lib/metrics/signal";

export type MeterSnapshot = {
  longPauses: number;
  pauseMs: number[];
  volumeSteadiness: number;
  pitchSteadiness: number;
  speaking: boolean;
};

/** On-device loudness, pitch steadiness, and gaps longer than 2 seconds. */
export class AnswerMeter {
  private context: AudioContext;
  private analyser: AnalyserNode;
  private timer: number | null = null;
  private silenceStarted: number | null = null;
  private heardSpeech = false;
  private pauses: number[] = [];
  private volumes: number[] = [];
  private pitches: number[] = [];
  speaking = false;
  paused = false;
  private readonly threshold = 0.018;

  constructor(stream: MediaStream) {
    this.context = new AudioContext();
    const source = this.context.createMediaStreamSource(stream);
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 2048;
    source.connect(this.analyser);
  }

  start() {
    const data = new Float32Array(this.analyser.fftSize);
    const tick = () => {
      if (this.paused) {
        this.timer = window.setTimeout(tick, 100);
        return;
      }
      this.analyser.getFloatTimeDomainData(data);
      const level = rms(data);
      const now = performance.now();
      if (level >= this.threshold) {
        this.heardSpeech = true;
        this.speaking = true;
        if (this.silenceStarted != null) {
          const gap = now - this.silenceStarted;
          if (gap > 2000) this.pauses.push(Math.round(gap));
          this.silenceStarted = null;
        }
        this.volumes.push(level);
        if (this.volumes.length % 3 === 0) {
          const pitch = estimatePitchHz(data, this.context.sampleRate);
          if (pitch) this.pitches.push(pitch);
        }
      } else if (this.heardSpeech) {
        this.speaking = false;
        if (this.silenceStarted == null) this.silenceStarted = now;
      }
      this.timer = window.setTimeout(tick, 100);
    };
    tick();
  }

  snapshot(): MeterSnapshot {
    return {
      longPauses: this.pauses.length,
      pauseMs: [...this.pauses],
      volumeSteadiness: steadiness(this.volumes),
      pitchSteadiness: steadiness(this.pitches),
      speaking: this.speaking,
    };
  }

  resetAnswer() {
    this.pauses = [];
    this.volumes = [];
    this.pitches = [];
    this.silenceStarted = null;
    this.heardSpeech = false;
    this.speaking = false;
  }

  async stop() {
    if (this.timer != null) window.clearTimeout(this.timer);
    await this.context.close();
  }
}

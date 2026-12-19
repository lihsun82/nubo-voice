"use client";

import { getNuboGuestConfigSnapshot } from "./nubo-guest-features.ts";
import { playMotif } from "./nubo-signature-tone.ts";
import { NuboOpeningInput } from "./nubo-opening-input.ts";
import type { NuboKioskLanguage } from "./nubo-kiosk-language";

const RING_URL = "/audio/nubo-guest-call-ring.mp3";
const clips = new Map<string, Promise<AudioBuffer>>();

function greetingUrl(language: NuboKioskLanguage) {
  return `/audio/nubo-jinxin-welcome-${language}-20261128.mp3?v=clear-hello`;
}

function loadClip(url: string) {
  const cached = clips.get(url);
  if (cached) return cached;
  const pending = (async () => {
    const response = await fetch(url, { cache: "force-cache", signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error("Call audio unavailable");
    const decoder = new OfflineAudioContext(1, 1, 48_000);
    return decoder.decodeAudioData(await response.arrayBuffer());
  })().catch((error) => {
    clips.delete(url);
    throw error;
  });
  clips.set(url, pending);
  return pending;
}

export function loadWelcome(language: NuboKioskLanguage) {
  return loadClip(greetingUrl(language));
}

export function preloadNuboCallOpening(language: NuboKioskLanguage) {
  void Promise.allSettled(language === "nan" ? [loadClip(RING_URL)] : [loadClip(RING_URL), loadClip(greetingUrl(language))]);
}

function playMedia(audio: HTMLAudioElement, url: string, timeout: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return resolve();
    let settled = false;
    function finish() {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeEventListener("ended", end);
      audio.removeEventListener("error", fail);
      signal?.removeEventListener("abort", end);
      audio.pause();
    }
    function end() { finish(); resolve(); }
    function fail() { finish(); reject(new Error("Call audio playback failed")); }
    const timer = window.setTimeout(fail, timeout);
    audio.addEventListener("ended", end, { once: true });
    signal?.addEventListener("abort", end, { once: true });
    audio.addEventListener("error", fail);
    audio.src = url;
    void audio.play().catch(fail);
  });
}

// GPT-Live only. Two 1.5 s rings separated by 0.7 s, on the original tap.
const LIVE_RING_URL = "/audio/nubo-live-ring-1500-700.mp3";
export async function playLiveDial(signal: AbortSignal, firstRingDone: () => void) {
  if (signal.aborted) return;
  const motif=getNuboGuestConfigSnapshot().liveDial;
  if(motif?.enabled){
    let ready=false;
    const once=()=>{if(!ready && !signal.aborted){ready=true;firstRingDone();}};
    try { await playMotif(motif,signal,once); } finally { once(); }
    return;
  }
  const audio = new Audio();
  // Use actual playout time so a slow download does not open a session early.
  const progress = () => {
    if (audio.currentTime < 1.5) return;
    audio.removeEventListener("timeupdate", progress);
    firstRingDone();
  };
  audio.addEventListener("timeupdate", progress);
  try {
    await playMedia(audio, LIVE_RING_URL, 6500, signal);
  } finally {
    audio.removeEventListener("timeupdate", progress);
    audio.removeAttribute("src");
    audio.load();
  }
}

export function playNuboCallTones() {
  return playMedia(new Audio(), RING_URL, 4000).catch(() => undefined);
}

// Start on the dial gesture. Both recordings use this output until the welcome ends.
export class NuboCallOpening {
  private context: AudioContext | null = null;
  private speakerShared = false;
  private resolveSession!: () => void;
  readonly sessionReady = new Promise<void>((resolve) => { this.resolveSession = resolve; });
  private readonly controller = new AbortController();
  private readonly media = new Audio();
  private speakerTimedOut = false;
  private readonly ready: Promise<void>;
  readonly ring: Promise<void>;
  readonly input = new NuboOpeningInput();

  readonly language: NuboKioskLanguage;

  constructor(language: NuboKioskLanguage) {
    this.language = language;
    try {
      try {
        this.context = new AudioContext({ latencyHint: "playback", sampleRate: 24000 });
      } catch {
        this.context = new AudioContext({ latencyHint: "playback" });
      }
      this.ready = this.context.resume();
    } catch (error) {
      this.ready = Promise.reject(error);
    }
    preloadNuboCallOpening(language);
    this.ring = this.play(RING_URL, 3200).catch(() => undefined);
  }

  shareSpeaker() {
    this.speakerShared = !!this.context;
    return this.context;
  }

  sessionConnected() { this.resolveSession(); }

  private async play(url: string, timeout: number) {
    const deadline = new AbortController();
    const stop = () => deadline.abort();
    const parent = this.controller.signal;
    if (parent.aborted) return;
    parent.addEventListener("abort", stop, { once: true });
    const timer = window.setTimeout(() => {
      this.speakerTimedOut = true;
      stop();
    }, timeout);
    const signal = deadline.signal;
    const context = this.context;
    // AudioContext.resume() and source.onended can stall on a tablet. The
    // budget includes loading, decoding, both playback paths and cancellation.
    let onAbort: () => void;
    const aborted = new Promise<null>((resolve) => {
      onAbort = () => resolve(null);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const ready = await Promise.race([Promise.all([this.ready, loadClip(url)]), aborted]);
      if (!ready || signal.aborted) return;
      const [, buffer] = ready;
      if (!context || context.state !== "running") throw new Error("Speaker unavailable");
      await new Promise<void>((resolve, reject) => {
        const source = context.createBufferSource();
        source.buffer = buffer;
        function finish() {
          signal.removeEventListener("abort", stop);
          source.disconnect();
          resolve();
        }
        function stop() {
          source.onended = null;
          source.stop();
          finish();
        }
        source.connect(context.destination);
        source.onended = finish;
        try {
          if (typeof buffer.getChannelData === "function") {
            const mono = buffer.getChannelData(0);
            const ratio = buffer.sampleRate / 16_000;
            const samples = new Float32Array(Math.floor(mono.length / ratio));
            for (let i = 0; i < samples.length; i++) samples[i] = mono[Math.floor(i * ratio)];
            this.input.reference(samples, performance.now());
          }
          source.start();
          signal.addEventListener("abort", stop, { once: true });
        } catch (error) {
          source.disconnect();
          reject(error);
        }
      });
    } catch {
      if (!signal.aborted) await playMedia(this.media, url, timeout, signal);
    } finally {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort!);
      parent.removeEventListener("abort", stop);
    }
  }

  async playGreeting() {
    if (this.speakerTimedOut || this.language === "nan") return;
    await this.play(greetingUrl(this.language), this.language === "zh" ? 5800 : 8500);
    const signal = this.controller.signal;
    if (signal.aborted) return;
    // An ended event means the buffer was rendered. Let the device drain
    // its output before the stored guest speech is delivered to the voice session.
    const latency = (this.context?.baseLatency || 0) + (this.context?.outputLatency || 0);
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(finish, Math.min(500, Math.max(100, latency * 1000)));
      function finish() {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      }
      signal.addEventListener("abort", finish, { once: true });
    });
  }

  close() {
    this.controller.abort();
    this.resolveSession();
    if (!this.speakerShared && this.context && this.context.state !== "closed") void this.context.close().catch(() => undefined);
  }
}

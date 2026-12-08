"use client";

export type NuboVoicePhase =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

let lastSpeakingAt = 0;
let delayedListeningTimer: number | null = null;
let currentPhase: NuboVoicePhase = "idle";
let pcmCaptureBlocked = false;
let pcmTailTimer: number | null = null;
const SPEAKING_HOLD_MS = 2400;
const NUBO_SILENT_STORAGE_KEY = "nubo_silent_until_wake";

function notifyNativePhase(phase: NuboVoicePhase) {
  try {
    const nativeBridge = (window as typeof window & {
      NuboNative?: { setVoicePhase?: (phase: string) => boolean };
    }).NuboNative;

    if (!nativeBridge?.setVoicePhase) return;

    // Explicit NUBO silence always wins over ambient Sense reactions.
    const isSilent =
      window.localStorage.getItem(NUBO_SILENT_STORAGE_KEY) === "true";
    nativeBridge.setVoicePhase(isSilent ? "speaking" : phase);
  } catch {
    // Browser-only NUBO keeps working when the native bridge is absent.
  }
}

function dispatchPhase(phase: NuboVoicePhase) {
  currentPhase = phase;
  window.dispatchEvent(
    new CustomEvent("nubo-voice-phase", { detail: { phase } }),
  );
  notifyNativePhase(phase);
}

export function notifyNuboVoicePhase(phase: NuboVoicePhase) {
  if (typeof window === "undefined") return;
  if (pcmCaptureBlocked && (phase === "listening" || phase === "thinking")) return;

  if (phase === "speaking") {
    lastSpeakingAt = Date.now();
    if (delayedListeningTimer !== null) {
      window.clearTimeout(delayedListeningTimer);
      delayedListeningTimer = null;
    }
    dispatchPhase("speaking");
    return;
  }

  if (phase === "listening") {
    const elapsed = Date.now() - lastSpeakingAt;
    const remaining = SPEAKING_HOLD_MS - elapsed;

    if (remaining > 0) {
      if (delayedListeningTimer !== null) {
        window.clearTimeout(delayedListeningTimer);
      }
      delayedListeningTimer = window.setTimeout(() => {
        delayedListeningTimer = null;
        dispatchPhase("listening");
      }, remaining);
      return;
    }
  }

  if (delayedListeningTimer !== null) {
    window.clearTimeout(delayedListeningTimer);
    delayedListeningTimer = null;
  }

  dispatchPhase(phase);
}

export function syncNuboPcmPlaybackPhase(active: boolean, echoTailMs: number) {
  if (typeof window === "undefined") return;
  if (pcmTailTimer !== null) {
    window.clearTimeout(pcmTailTimer);
    pcmTailTimer = null;
  }
  if (active) {
    pcmCaptureBlocked = true;
    notifyNuboVoicePhase("speaking");
  } else if (pcmCaptureBlocked) {
    // The capture path mutes the same speaker-echo tail.
    pcmTailTimer = window.setTimeout(() => {
      pcmTailTimer = null;
      pcmCaptureBlocked = false;
      if (currentPhase === "speaking") {
        lastSpeakingAt = 0;
        notifyNuboVoicePhase("listening");
      }
    }, echoTailMs);
  }
}

// Live already observes the incoming audio tail. The legacy 2.4s caption hold
// remains in force for other engines, including the PCM echo guard above.
export function syncNuboLivePlaybackPhase(active: boolean) {
  if (typeof window === "undefined" || pcmCaptureBlocked) return;
  if (delayedListeningTimer !== null) {
    window.clearTimeout(delayedListeningTimer);
    delayedListeningTimer = null;
  }
  lastSpeakingAt = 0;
  dispatchPhase(active ? "speaking" : "listening");
}

"use client";

import { useEffect, useState } from "react";
import {
  getNuboGuestConfigSnapshot,
  setNuboGuestConfigSnapshot,
  type NuboGuestRuntimeConfig,
} from "@/lib/nubo-guest-features";
import { NUBO_VOICE_PROFILE_STORAGE_KEY } from "@/lib/nubo-voice-profile";
import { NUBO_VOICE_TUNING_STORAGE_KEY } from "@/lib/nubo-voice-tuning";
import {
  canApplyNuboRuntimeUpdate,
  observeNuboRuntimeVersion,
} from "@/lib/nubo-runtime-update";

const SEEN_KEY = "nubo_guest_config_seen_v1";
const RUNTIME_SEEN_KEY = "nubo_runtime_seen_v1";
const RUNTIME_HISTORY_KEY = "nubo_runtime_history_v1";
const PROFILE_BACKUP_KEY = "nubo_guest_original_voice_profile_v1";
const TUNING_BACKUP_KEY = "nubo_guest_original_voice_tuning_v1";
const EMPTY = "__empty__";

function applyLocalOverride(key: string, backupKey: string, value: unknown | null) {
  const backup = window.localStorage.getItem(backupKey);
  if (value === null) {
    if (backup !== null) {
      if (backup === EMPTY) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, backup);
      window.localStorage.removeItem(backupKey);
    }
    return;
  }
  if (backup === null) {
    window.localStorage.setItem(backupKey, window.localStorage.getItem(key) ?? EMPTY);
  }
  window.localStorage.setItem(key, JSON.stringify(value));
}

function syncGuestConfig(value: NuboGuestRuntimeConfig) {
  setNuboGuestConfigSnapshot(value);
  window.dispatchEvent(new Event("nubo:guest-config"));
  document.documentElement.dataset.nuboRoom = value.room?.roomNumber ?? "front-desk";
  const revision = String(value.revision);
  if (window.sessionStorage.getItem(SEEN_KEY) === revision) return false;
  window.sessionStorage.setItem(SEEN_KEY, revision);
  applyLocalOverride(NUBO_VOICE_PROFILE_STORAGE_KEY, PROFILE_BACKUP_KEY, value.voiceProfile);
  applyLocalOverride(NUBO_VOICE_TUNING_STORAGE_KEY, TUNING_BACKUP_KEY, value.voiceTuning);
  // A fresh voice session must receive new speech tools and voice parameters.
  return true;
}

function runtimeHistory() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RUNTIME_HISTORY_KEY) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string").slice(-8)
      : [];
  } catch {
    return [];
  }
}

function rememberRuntimeVersion(version: string) {
  const history = runtimeHistory().filter((value) => value !== version);
  history.push(version);
  window.localStorage.setItem(RUNTIME_HISTORY_KEY, JSON.stringify(history.slice(-8)));
  window.sessionStorage.setItem(RUNTIME_SEEN_KEY, version);
}

function readVisibleVoicePhase(fallback: string) {
  return document.querySelector<HTMLElement>(".nubo-kiosk-stage")?.dataset.phase || fallback;
}

function canReloadVoiceRuntime(phase: string) {
  const visiblePhase = readVisibleVoicePhase(phase);
  return canApplyNuboRuntimeUpdate(document.visibilityState, visiblePhase);
}

export function NuboGuestConfigRuntime() {
  const [deskFace, setDeskFace] = useState(false);
  useEffect(() => {
    if (deskFace) return () => { window.dispatchEvent(new Event("nubo:desk-face-stop")); };
  }, [deskFace]);
  useEffect(() => {
    let disposed = false;
    let busy = false;
    let retryAfter = 0;
    let voicePhase = "idle";
    let pendingReload = false;
    let pendingRuntimeVersion = "";
    let candidateRuntimeVersion = "";
    let candidateObservations = 0;

    const tryApplyPendingReload = () => {
      if (disposed || !pendingReload || !canReloadVoiceRuntime(voicePhase)) return;
      pendingReload = false;
      if (pendingRuntimeVersion) rememberRuntimeVersion(pendingRuntimeVersion);
      window.dispatchEvent(new Event("nubo:runtime-update-applying"));
      window.location.reload();
    };

    const observeRuntime = (version: unknown) => {
      const observation = observeNuboRuntimeVersion({
        serverVersion: version,
        currentVersion: window.sessionStorage.getItem(RUNTIME_SEEN_KEY),
        history: runtimeHistory(),
        candidateVersion: candidateRuntimeVersion,
        candidateObservations,
      });
      candidateRuntimeVersion = observation.candidateVersion;
      candidateObservations = observation.candidateObservations;
      if (observation.baselineVersion) {
        rememberRuntimeVersion(observation.baselineVersion);
      }
      if (!observation.readyVersion) return false;
      pendingRuntimeVersion = observation.readyVersion;
      return true;
    };

    const poll = async () => {
      if (disposed || busy || document.visibilityState !== "visible" || Date.now() < retryAfter) return;
      busy = true;
      try {
        const response = await fetch("/api/guest-config", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!disposed) setDeskFace(response.ok && response.headers.get("X-Nubo-Desk-Face") === "1");
        if (observeRuntime(response.headers.get("X-Nubo-Runtime-Version"))) {
          pendingReload = true;
          tryApplyPendingReload();
        }
        if (response.status === 401 || response.status === 403) {
          // Unpaired guest tablets do not need to retry every two seconds.
          retryAfter = Date.now() + 30_000;
          return;
        }
        if (!response.ok) {
          retryAfter = Date.now() + 10_000;
          return;
        }
        retryAfter = 0;
        const config = await response.json() as NuboGuestRuntimeConfig;
        if (!disposed) {
          if (Number.isFinite(config.revision) &&
              config.revision !== getNuboGuestConfigSnapshot().revision &&
              syncGuestConfig(config)) {
            pendingReload = true;
          }
          tryApplyPendingReload();
        }
      } catch {
        if (!disposed) setDeskFace(false);
        // Keep the last working settings if the network is briefly unavailable.
        retryAfter = Date.now() + 10_000;
      } finally {
        busy = false;
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 2_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        tryApplyPendingReload();
        void poll();
      }
    };
    const onVoicePhase = (event: Event) => {
      const next = (event as CustomEvent<{ phase?: string }>).detail?.phase;
      if (next) voicePhase = next;
      tryApplyPendingReload();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tryApplyPendingReload);
    window.addEventListener("nubo:native-foreground", tryApplyPendingReload);
    window.addEventListener("nubo-voice-phase", onVoicePhase);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tryApplyPendingReload);
      window.removeEventListener("nubo:native-foreground", tryApplyPendingReload);
      window.removeEventListener("nubo-voice-phase", onVoicePhase);
    };
  }, []);

  return deskFace ? <iframe title="Google 臉部偵測測試" src="/desk-face/panel.html" allow="camera 'self'; microphone 'none'"
    style={{ display: "block", width: "100%", maxWidth: 580, height: 56, border: 0, alignSelf: "center", order: 20 }} /> : null;
}

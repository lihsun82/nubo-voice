"use client";

import { createContext, useEffect, useState, type ReactNode } from "react";
import { isDeskAvatarSettings, type DeskAvatarSettings } from "@/lib/nubo-desk-avatar";
import { pilotHealth } from "@/lib/nubo-wake-meter";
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
  const prior=getNuboGuestConfigSnapshot();
  setNuboGuestConfigSnapshot(value);
  window.dispatchEvent(new Event("nubo:guest-config"));
  document.documentElement.dataset.nuboRoom = value.room?.roomNumber ?? "front-desk";
  const revision = String(value.revision);
  if (window.sessionStorage.getItem(SEEN_KEY) === revision) return false;
  window.sessionStorage.setItem(SEEN_KEY, revision);
  applyLocalOverride(NUBO_VOICE_PROFILE_STORAGE_KEY, PROFILE_BACKUP_KEY, value.voiceProfile);
  applyLocalOverride(NUBO_VOICE_TUNING_STORAGE_KEY, TUNING_BACKUP_KEY, value.voiceTuning);
  // Wake-only changes can be applied in place, even while a call or YouTube is active.
  const voiceSettings = (config:NuboGuestRuntimeConfig) => {
    const {revision,wake201,roomWakeEnabled,roomWakePhrase,wakeWords,idleSeconds,x1Avatar,...rest}=config;
    return JSON.stringify(rest,(key,value)=>key==="updatedAt" ? undefined : value);
  };
  if (prior.room && value.room && (prior.wake201!==value.wake201 || prior.roomWakeEnabled!==value.roomWakeEnabled ||
      prior.roomWakePhrase!==value.roomWakePhrase) && voiceSettings(prior)===voiceSettings(value)) return false;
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

export const NuboAvatarContext = createContext<DeskAvatarSettings | undefined>(undefined);

export function NuboGuestConfigRuntime({ wakeEnabled = false, authorized = false, initialAvatar, children }: {
  wakeEnabled?: boolean; authorized?:boolean; initialAvatar?: DeskAvatarSettings; children: ReactNode;
}) {
  const [avatar,setAvatar] = useState(initialAvatar);
  useEffect(() => {
    let disposed = false;
    let busy = false;
    let retryAfter = 0;
    // Leave time for a second poll before the 15-second wake lease expires.
    let failures = 0;
    const backOff = () => {
      retryAfter = Date.now() + Math.min(10_000, 1_000 * 2 ** Math.min(failures++, 4));
    };
    let voicePhase = "idle";
    const hints:Record<string,string>={};
    // Request only the Android product code and OS version for authorized equipment.
    const ua=(navigator as Navigator & {userAgentData?:{getHighEntropyValues?:(keys:string[])=>Promise<{model?:string;platformVersion?:string}>}}).userAgentData;
    if (authorized && /Android/i.test(navigator.userAgent) && ua?.getHighEntropyValues) {
      void Promise.resolve().then(()=>ua.getHighEntropyValues!(["model","platformVersion"])).then(values=>{
        if (disposed) return;
        if(values.model) hints["X-Nubo-Model"]=encodeURIComponent(values.model.slice(0,64));
        if(values.platformVersion) hints["X-Nubo-Android"]=encodeURIComponent(values.platformVersion.slice(0,14));
      }).catch(()=>{});
    }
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

    const syncVisuals = (x1Avatar?: NuboGuestRuntimeConfig["x1Avatar"], revoked = false) => {
      const current = getNuboGuestConfigSnapshot();
      const stopFeatures = revoked && current.room && (current.musicEnabled || current.roomWakeEnabled);
      if (revoked) setAvatar(undefined);
      else if (isDeskAvatarSettings(x1Avatar)) {
        setAvatar(last => JSON.stringify(last) === JSON.stringify(x1Avatar) ? last : x1Avatar);
      }
      if (!stopFeatures && JSON.stringify(current.x1Avatar) === JSON.stringify(x1Avatar)) return;
      setNuboGuestConfigSnapshot({ ...current, x1Avatar, ...(stopFeatures ? { musicEnabled: false, roomWakeEnabled: false } : {}) });
      window.dispatchEvent(new Event("nubo:guest-config"));
    };
    // A disconnected room cannot receive an owner's off command. Expire only
    // hands-free standby, leaving any active call and other features intact.
    let expireWake = 0;
    const limitWake = (value: NuboGuestRuntimeConfig) => {
      window.clearTimeout(expireWake);
      if (!value.room || !value.roomWakeEnabled) return;
      expireWake = window.setTimeout(() => {
        const current = getNuboGuestConfigSnapshot();
        if (disposed || !current.room || !current.roomWakeEnabled) return;
        setNuboGuestConfigSnapshot({ ...current, roomWakeEnabled: false, roomWakePhrase: undefined });
        window.dispatchEvent(new Event("nubo:guest-config"));
      }, 15_000);
    };
    const poll = async () => {
      if (disposed || busy || document.visibilityState !== "visible" || Date.now() < retryAfter) return;
      busy = true;
      const request = new AbortController();
      const timeout = window.setTimeout(() => request.abort(), 4_000);
      try {
        const x1 = "NuboNative" in window || /NUBO-Android\/\d+/i.test(navigator.userAgent) ||
          (/Android\b[^)]*;\s*wv\)/i.test(navigator.userAgent) &&
            /^android-v\d+$/i.test(new URLSearchParams(location.search).get("native") ?? ""));
        const probe = document.querySelector<HTMLElement>("[data-wake-201]");
        const response = await fetch("/api/guest-config", {
          signal: request.signal,
          headers: {
            ...hints,
            ...(document.querySelector('[data-instant-response="2.2"]') ? {"X-Nubo-Instant":"2.2"} : {}),
            ...(probe ? {"X-Nubo-Wake-Health":pilotHealth(probe.getAttribute("data-wake-201"),probe.dataset.roomWake)} : {}),
            "X-Nubo-Phase":readVisibleVoicePhase(voicePhase),
            ...(x1 ? { "X-Nubo-Surface": "x1" } : {}),
            "X-Nubo-Wake-Panel": document.querySelector("[data-room-wake-panel]") ? "ready" : "pending",
            "X-Nubo-YouTube": document.querySelector("[data-room-youtube]") ? "ready" : "pending",
            "X-Nubo-Avatar": document.documentElement.dataset.nuboAvatar ?? "pending",
          },
          cache: "no-store",
          credentials: "same-origin",
        });
        const token=response.headers.get("X-Nubo-Stats");
        if(response.ok && token)window.dispatchEvent(new CustomEvent("nubo-usage-binding",{detail:token}));
        const wake = response.headers.get("X-Nubo-Auto-Wake");
        if (!disposed && response.ok && wake !== null && (wake === "1") !== wakeEnabled) {
          if (wake === "0") window.dispatchEvent(new Event("nubo:stop-auto-wake"));
          pendingReload = true;
        }
        if (observeRuntime(response.headers.get("X-Nubo-Runtime-Version"))) {
          pendingReload = true;
          tryApplyPendingReload();
        }
        if (!disposed && [401,403,409].includes(response.status)) syncVisuals(undefined, true);
        if (response.status === 401 || response.status === 403) {
          // Unpaired guest tablets do not need to retry every two seconds.
          retryAfter = Date.now() + 30_000;
          return;
        }
        if (!response.ok) {
          if (response.status >= 500) backOff();
          else retryAfter = Date.now() + 10_000;
          return;
        }
        const config = await response.json() as NuboGuestRuntimeConfig;
        failures = 0;
        retryAfter = 0;
        if (!disposed) {
          if (Number.isFinite(config.revision)) limitWake(config);
          // A visual update must not reload an active call or change the room profile.
          syncVisuals(config.x1Avatar);
          const current = getNuboGuestConfigSnapshot();
          if (Number.isFinite(config.revision) &&
              (config.revision !== current.revision || config.musicEnabled !== current.musicEnabled ||
                config.wake201 !== current.wake201 ||
                config.roomWakeEnabled !== current.roomWakeEnabled || config.roomWakePhrase !== current.roomWakePhrase ||
                config.room?.roomNumber !== current.room?.roomNumber) &&
              syncGuestConfig(config)) {
            pendingReload = true;
          }
          tryApplyPendingReload();
        }
      } catch {
        // Keep the last working settings if the network is briefly unavailable.
        backOff();
      } finally {
        window.clearTimeout(timeout);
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
      window.clearTimeout(expireWake);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tryApplyPendingReload);
      window.removeEventListener("nubo:native-foreground", tryApplyPendingReload);
      window.removeEventListener("nubo-voice-phase", onVoicePhase);
    };
  }, [wakeEnabled, authorized]);

  return <NuboAvatarContext.Provider value={avatar}>{children}</NuboAvatarContext.Provider>;
}

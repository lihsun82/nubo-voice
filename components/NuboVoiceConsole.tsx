"use client";

import { useEffect, useState } from "react";
import { NuboLiveVoiceConsole } from "@/components/NuboLiveVoiceConsole";
import { GeminiVoiceConsole } from "@/components/GeminiVoiceConsole";
import { OpenAIRealtimeVoiceConsoleFixed } from "@/components/OpenAIRealtimeVoiceConsoleFixed";
import { NuboVoiceProfileRuntime } from "@/components/NuboVoiceProfileRuntime";
import {
  NUBO_DEFAULT_VOICE_PROFILE,
  type NuboVoiceProfile,
} from "@/lib/nubo-voice-profile";
import type { NuboVoicePhase } from "@/lib/nubo-voice-phase";

const EXTERNAL_RETURN_KEY = "nubo_external_app_return_v1";

function dispatchVoiceLevel(level: number) {
  window.dispatchEvent(
    new CustomEvent("nubo:voice-level", { detail: { level } }),
  );
}

function getNuboVoiceAudioOutputs() {
  return Array.from(
    document.querySelectorAll<HTMLAudioElement>(
      'audio[data-nubo-voice-output="true"]',
    ),
  );
}

function dedupeNuboVoiceAudioOutputs() {
  const outputs = getNuboVoiceAudioOutputs();
  if (outputs.length <= 1) return;

  // Keep only the newest Realtime voice output. Any older audio element belongs
  // to a stale peer connection and can cause the same reply to overlap twice.
  const keep = outputs[outputs.length - 1];
  for (const audio of outputs) {
    if (audio === keep) continue;
    audio.pause();
    audio.srcObject = null;
    audio.remove();
  }
}

function stopBrowserVoiceOutput() {
  window.speechSynthesis?.cancel();
  dispatchVoiceLevel(0);

  document.querySelectorAll<HTMLAudioElement>("audio").forEach((audio) => {
    audio.pause();
    if (audio.dataset.nuboVoiceOutput === "true") {
      audio.srcObject = null;
      audio.remove();
    }
  });
}

// Configuration changes are reloaded by NuboGuestConfigRuntime when idle.
// A storage event must not tear down an in-progress call.
export function NuboVoiceConsole({
  profile = NUBO_DEFAULT_VOICE_PROFILE,
  voiceRoom,
  liveTarget,
  deskFaceAutoWakeEnabled = false,
}: {
  profile?: NuboVoiceProfile;
  voiceRoom?: string;
  liveTarget?: { room: string | null } | null;
  deskFaceAutoWakeEnabled?: boolean;
}) {
  const [backup, setBackup] = useState(false);
  useEffect(() => {
    // Erase codes left by the former private trial UI, including after a room change.
    try { window.sessionStorage.removeItem("nubo_openai_voice_access_v1"); } catch { /* Storage may be disabled. */ }
    const keepHealthySession = () => {
      if (document.visibilityState === "visible") {
        window.localStorage.removeItem(EXTERNAL_RETURN_KEY);
        dedupeNuboVoiceAudioOutputs();
      }
    };

    const stopOnPageExit = () => {
      stopBrowserVoiceOutput();
    };

    const handleVoicePhase = (event: Event) => {
      const phase = (event as CustomEvent<{ phase?: NuboVoicePhase }>).detail
        ?.phase;
      if (phase === "speaking") {
        // Browser TTS is never allowed to speak over the active cloud voice.
        window.speechSynthesis?.cancel();
        dedupeNuboVoiceAudioOutputs();
      }
    };

    const audioObserver = new MutationObserver(() => {
      dedupeNuboVoiceAudioOutputs();
    });
    audioObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });

    document.addEventListener("visibilitychange", keepHealthySession, true);
    window.addEventListener("focus", keepHealthySession, true);
    window.addEventListener("pageshow", keepHealthySession, true);
    window.addEventListener("pagehide", stopOnPageExit, true);
    window.addEventListener("beforeunload", stopOnPageExit, true);
    window.addEventListener("nubo-voice-phase", handleVoicePhase);

    keepHealthySession();

    return () => {
      audioObserver.disconnect();
      stopBrowserVoiceOutput();
      document.removeEventListener("visibilitychange", keepHealthySession, true);
      window.removeEventListener("focus", keepHealthySession, true);
      window.removeEventListener("pageshow", keepHealthySession, true);
      window.removeEventListener("pagehide", stopOnPageExit, true);
      window.removeEventListener("beforeunload", stopOnPageExit, true);
      window.removeEventListener("nubo-voice-phase", handleVoicePhase);
    };
  }, []);

  // The signed room or admin session selects the engine on both X1 and Web.
  // A native bridge only provides device capabilities, never authorization.
  if (liveTarget && !backup) {
    return <NuboLiveVoiceConsole room={liveTarget.room} onBackup={() => setBackup(true)}
      deskFaceAutoWakeEnabled={deskFaceAutoWakeEnabled && liveTarget.room === null} />;
  }
  const profileKey = `${profile.engine}:${profile.voice}:${profile.personality}`;

  return (
    <>
      {backup && <div role="status" style={{ position: "fixed", zIndex: 100, top: 6, left: "50%",
        transform: "translateX(-50%)", background: "#182a44", color: "#fff", borderRadius: 10, padding: "6px 14px",
        width: "max-content", maxWidth: "94%", fontSize: 14, pointerEvents: "none" }}>暫用備用聲線 · 重新整理可切回共用聲線</div>}
      <NuboVoiceProfileRuntime profile={profile} />
      {profile.engine === "openai" && voiceRoom ? (
        <OpenAIRealtimeVoiceConsoleFixed key={voiceRoom + ":" + profileKey} profile={profile} voiceRoom={voiceRoom} />
      ) : (
        <GeminiVoiceConsole key={profileKey} />
      )}
    </>
  );
}

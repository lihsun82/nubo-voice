"use client";

import { useEffect } from "react";
import { OpenAIRealtimeVoiceConsole, NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY } from "@/components/OpenAIRealtimeVoiceConsole";
import {
  NUBO_LANGUAGE_MODE_EVENT,
  buildNuboLanguageInstruction,
  readNuboLanguageMode,
  type NuboLanguageMode,
} from "@/lib/nubo-language-mode";
import { getNuboNoiseReductionType } from "@/lib/nubo-smart-noise";
import { getNuboVoiceOption, type NuboVoiceGender, type NuboVoiceProfile } from "@/lib/nubo-voice-profile";
import {
  NUBO_VOICE_TUNING_EVENT,
  buildNuboVoicePerformanceInstruction,
  readNuboVoiceTuning,
  type NuboVoiceTuning,
} from "@/lib/nubo-voice-tuning";

const NUBO_REALTIME_PROXY_URL = "/api/realtime-token";
const NUBO_SERVER_VAD_SILENCE_MS = 400;

let realtimeChannel: RTCDataChannel | null = null;
let realtimeBaseInstructions = "";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function buildInstructions(
  gender: NuboVoiceGender,
  tuning: NuboVoiceTuning,
  languageMode = readNuboLanguageMode(),
) {
  return [
    realtimeBaseInstructions,
    buildNuboVoicePerformanceInstruction(tuning, gender),
    buildNuboLanguageInstruction(languageMode),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function applyLowLatencyTurnDetection(input: Record<string, unknown>) {
  input.turn_detection = {
    type: "server_vad",
    threshold: 0.5,
    prefix_padding_ms: 300,
    silence_duration_ms: NUBO_SERVER_VAD_SILENCE_MS,
    create_response: true,
    interrupt_response: true,
  };
}

function normalizeSession(session: string, profile: NuboVoiceProfile) {
  if (!session.trim()) return "";

  try {
    const payload = JSON.parse(session) as Record<string, unknown>;
    const tuning = readNuboVoiceTuning();
    const audio = asRecord(payload.audio);
    const input = asRecord(audio.input);
    const output = asRecord(audio.output);

    // Keep the user's human-like speaking style and exact selected speed.
    output.voice = profile.voice;
    output.speed = tuning.speed;
    input.noise_reduction = {
      type: getNuboNoiseReductionType(),
    };
    applyLowLatencyTurnDetection(input);
    audio.input = input;
    audio.output = output;
    payload.audio = audio;

    realtimeBaseInstructions =
      typeof payload.instructions === "string" ? payload.instructions.trim() : "";
    payload.instructions = buildInstructions(getNuboVoiceOption(profile)?.gender ?? "neutral", tuning);
    payload.type = "realtime";
    payload.model = "gpt-realtime-2.1-mini";
    return JSON.stringify(payload);
  } catch {
    throw new Error("高擬人語音設定格式不正確，請重新整理後再試。");
  }
}

function sendLiveSessionUpdate(
  gender: NuboVoiceGender,
  tuning = readNuboVoiceTuning(),
  languageMode = readNuboLanguageMode(),
) {
  if (!realtimeChannel || realtimeChannel.readyState !== "open") return false;

  realtimeChannel.send(
    JSON.stringify({
      type: "session.update",
      session: {
        type: "realtime",
        instructions: buildInstructions(gender, tuning, languageMode),
        audio: {
          input: {
            noise_reduction: {
              type: getNuboNoiseReductionType(),
            },
            turn_detection: {
              type: "server_vad",
              threshold: 0.5,
              prefix_padding_ms: 300,
              silence_duration_ms: NUBO_SERVER_VAD_SILENCE_MS,
              create_response: true,
              interrupt_response: true,
            },
          },
          output: {
            speed: tuning.speed,
          },
        },
      },
    }),
  );
  return true;
}

function isHtmlResponse(contentType: string | null, body: string) {
  return Boolean(
    contentType?.includes("text/html") ||
      /^\s*<!doctype html/i.test(body) ||
      /^\s*<html/i.test(body),
  );
}

type TurnTiming = {
  speechStoppedAt: number;
  responseCreatedAt: number;
  firstAudioAt: number;
  toolStartedAt: number;
  toolFinishedAt: number;
};

function createTurnTiming(): TurnTiming {
  return {
    speechStoppedAt: 0,
    responseCreatedAt: 0,
    firstAudioAt: 0,
    toolStartedAt: 0,
    toolFinishedAt: 0,
  };
}

export function OpenAIRealtimeVoiceConsoleFixed({
  profile,
  ownerRoom,
}: {
  profile: NuboVoiceProfile;
  ownerRoom?: string;
}) {
  const gender = getNuboVoiceOption(profile)?.gender ?? "neutral";
  useEffect(() => {
    const nativeCreateDataChannel = RTCPeerConnection.prototype.createDataChannel;
    let updateTimer: number | null = null;
    let turnTiming = createTurnTiming();

    RTCPeerConnection.prototype.createDataChannel = function patchedCreateDataChannel(
      label: string,
      dataChannelDict?: RTCDataChannelInit,
    ) {
      const peer = this;
      const channel = Reflect.apply(nativeCreateDataChannel, this, [
        label,
        dataChannelDict,
      ]) as RTCDataChannel;

      if (label === "oai-events") {
        realtimeChannel = channel;
        channel.addEventListener("message", (message) => {
          try {
            const event = JSON.parse(message.data) as {
              type?: string;
              name?: string;
            };
            const type = event.type ?? "";
            const now = performance.now();

            if (type === "input_audio_buffer.speech_stopped") {
              turnTiming = createTurnTiming();
              turnTiming.speechStoppedAt = now;
            } else if (type === "response.created") {
              turnTiming.responseCreatedAt = now;
            } else if (type === "response.function_call_arguments.done") {
              turnTiming.toolStartedAt = now;
            } else if (type === "conversation.item.created" && turnTiming.toolStartedAt) {
              turnTiming.toolFinishedAt = now;
            } else if (
              (type === "response.output_audio.delta" ||
                type === "response.audio.delta") &&
              !turnTiming.firstAudioAt
            ) {
              turnTiming.firstAudioAt = now;
              const endpointMs = turnTiming.speechStoppedAt
                ? Math.round(turnTiming.responseCreatedAt - turnTiming.speechStoppedAt)
                : null;
              const modelToAudioMs = turnTiming.responseCreatedAt
                ? Math.round(turnTiming.firstAudioAt - turnTiming.responseCreatedAt)
                : null;
              const totalMs = turnTiming.speechStoppedAt
                ? Math.round(turnTiming.firstAudioAt - turnTiming.speechStoppedAt)
                : null;
              const toolMs =
                turnTiming.toolStartedAt && turnTiming.toolFinishedAt
                  ? Math.round(turnTiming.toolFinishedAt - turnTiming.toolStartedAt)
                  : null;

              void peer.getStats().then((stats) => {
                let rttMs: number | null = null;
                let jitterMs: number | null = null;
                let packetsLost: number | null = null;
                stats.forEach((report) => {
                  if (
                    report.type === "candidate-pair" &&
                    report.state === "succeeded" &&
                    typeof report.currentRoundTripTime === "number"
                  ) {
                    rttMs = Math.round(report.currentRoundTripTime * 1000);
                  }
                  if (report.type === "inbound-rtp" && report.kind === "audio") {
                    if (typeof report.jitter === "number") {
                      jitterMs = Math.round(report.jitter * 1000);
                    }
                    if (typeof report.packetsLost === "number") {
                      packetsLost = report.packetsLost;
                    }
                  }
                });

                const detail = {
                  endpointMs,
                  modelToAudioMs,
                  totalMs,
                  toolMs,
                  rttMs,
                  jitterMs,
                  packetsLost,
                };
                console.info("[NUBO latency]", detail);
                window.dispatchEvent(
                  new CustomEvent("nubo:latency-sample", { detail }),
                );
              });
            }
          } catch {
            // Ignore non-JSON Realtime control messages.
          }
        });
      }
      return channel;
    };

    const scheduleLiveUpdate = (
      tuning = readNuboVoiceTuning(),
      languageMode = readNuboLanguageMode(),
    ) => {
      if (updateTimer) window.clearTimeout(updateTimer);
      updateTimer = window.setTimeout(() => {
        updateTimer = null;
        sendLiveSessionUpdate(gender, tuning, languageMode);
      }, 120);
    };

    const handleLiveTuning = (event: Event) => {
      const tuning =
        (event as CustomEvent<NuboVoiceTuning>).detail ?? readNuboVoiceTuning();
      scheduleLiveUpdate(tuning, readNuboLanguageMode());
    };

    const handleLanguageMode = (event: Event) => {
      const languageMode =
        (event as CustomEvent<NuboLanguageMode>).detail ?? readNuboLanguageMode();
      scheduleLiveUpdate(readNuboVoiceTuning(), languageMode);
    };

    const handleNoiseReady = () => {
      scheduleLiveUpdate(readNuboVoiceTuning(), readNuboLanguageMode());
    };

    window.addEventListener(NUBO_VOICE_TUNING_EVENT, handleLiveTuning);
    window.addEventListener(NUBO_LANGUAGE_MODE_EVENT, handleLanguageMode);
    window.addEventListener("nubo:smart-noise-ready", handleNoiseReady);

    return () => {
      if (updateTimer) window.clearTimeout(updateTimer);
      window.removeEventListener(NUBO_VOICE_TUNING_EVENT, handleLiveTuning);
      window.removeEventListener(NUBO_LANGUAGE_MODE_EVENT, handleLanguageMode);
      window.removeEventListener("nubo:smart-noise-ready", handleNoiseReady);
      RTCPeerConnection.prototype.createDataChannel = nativeCreateDataChannel;
      realtimeChannel = null;
      realtimeBaseInstructions = "";
    };
  }, [gender]);

  // One server-side offer binds the saved voice before any audio is generated.
  // The browser never needs a second, unused Realtime client secret.
  const postOffer = async (sdp: string, session: string) => {
    if (!sdp.trim()) throw new Error("語音連線資料不完整，請再試一次。");
    const form = new FormData();
    form.append("sdp", sdp);
    form.append("session", normalizeSession(session, profile));
    const headers = new Headers();
    if (ownerRoom) {
      headers.set("X-Nubo-Admin-Action", "1");
      headers.set("X-Nubo-Voice-Room", ownerRoom);
    } else {
      headers.set("X-Nubo-Voice-Access", window.sessionStorage.getItem(NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY)?.trim() || "");
    }
    const response = await fetch(NUBO_REALTIME_PROXY_URL, {
      method: "POST", body: form, headers, credentials: "same-origin", cache: "no-store",
    });
    if (response.ok) return response;
    const text = await response.text();
    if (isHtmlResponse(response.headers.get("content-type"), text)) {
      throw new Error("語音服務尚未就緒，請重新整理後再試。");
    }
    let message = "語音連線失敗，請稍後再試。";
    try {
      const payload = JSON.parse(text);
      if (typeof payload?.error === "string" && payload.error) message = payload.error;
    } catch { /* A non-JSON response has no safe message for the guest. */ }
    throw Object.assign(new Error(message), { status: response.status });
  };

  return <OpenAIRealtimeVoiceConsole profile={profile} ownerRoom={ownerRoom} postOffer={postOffer} />;
}

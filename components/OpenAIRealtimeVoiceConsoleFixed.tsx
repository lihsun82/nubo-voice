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

const OPENAI_REALTIME_CALL_URL = "https://api.openai.com/v1/realtime/calls";
const NUBO_REALTIME_PROXY_URL = "/api/realtime-token";
const NUBO_SERVER_VAD_SILENCE_MS = 400;

let realtimeChannel: RTCDataChannel | null = null;
let realtimeBaseInstructions = "";

async function formValueToText(value: FormDataEntryValue | null) {
  if (typeof value === "string") return value;
  if (value instanceof Blob) return value.text();
  return "";
}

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
  previewAccess,
}: {
  profile: NuboVoiceProfile;
  previewAccess?: string;
}) {
  useEffect(() => {
    const nativeFetch = window.fetch.bind(window);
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
        sendLiveSessionUpdate(getNuboVoiceOption(profile)?.gender ?? "neutral", tuning, languageMode);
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

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (
        url !== OPENAI_REALTIME_CALL_URL ||
        !(init?.body instanceof FormData)
      ) {
        return nativeFetch(input, init);
      }

      const originalForm = init.body;
      const sdp = await formValueToText(originalForm.get("sdp"));
      const normalizedSession = normalizeSession(
        await formValueToText(originalForm.get("session")), profile,
      );

      if (!sdp.trim()) {
        throw new Error("OpenAI Realtime SDP 建立失敗，請重新啟動 NUBO。");
      }

      const proxyForm = new FormData();
      proxyForm.append("sdp", sdp);
      if (normalizedSession) proxyForm.append("session", normalizedSession);

      const accessCode = previewAccess || window.sessionStorage.getItem(NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY)?.trim() || "";
      const response = await nativeFetch(NUBO_REALTIME_PROXY_URL, {
        method: "POST",
        body: proxyForm,
        headers: { "X-Nubo-Voice-Access": accessCode },
        cache: "no-store",
      });

      if (response.ok) return response;

      const body = await response.text();
      const contentType = response.headers.get("content-type");

      if (isHtmlResponse(contentType, body)) {
        throw new Error("高擬人語音路由尚未就緒，請重新整理後再啟動 NUBO。");
      }

      try {
        const payload = JSON.parse(body) as {
          error?: unknown;
          code?: unknown;
        };
        if (typeof payload.error === "string" && payload.error.trim()) {
          const code =
            typeof payload.code === "string" && payload.code.trim()
              ? `（${payload.code.trim()}）`
              : "";
          throw new Error(`${payload.error.trim()}${code}`);
        }
      } catch (cause) {
        if (
          cause instanceof Error &&
          cause.message !== "Unexpected end of JSON input"
        ) {
          throw cause;
        }
      }

      throw new Error("高擬人即時語音連線建立失敗，請稍後再試。");
    };

    return () => {
      if (updateTimer) window.clearTimeout(updateTimer);
      window.removeEventListener(NUBO_VOICE_TUNING_EVENT, handleLiveTuning);
      window.removeEventListener(NUBO_LANGUAGE_MODE_EVENT, handleLanguageMode);
      window.removeEventListener("nubo:smart-noise-ready", handleNoiseReady);
      RTCPeerConnection.prototype.createDataChannel = nativeCreateDataChannel;
      window.fetch = nativeFetch;
      realtimeChannel = null;
      realtimeBaseInstructions = "";
    };
  }, [previewAccess, profile]);

  return <OpenAIRealtimeVoiceConsole profile={profile} previewAccess={previewAccess} />;
}

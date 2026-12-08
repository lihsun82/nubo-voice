"use client";

import { callMeter, estimate } from "@/lib/nubo-call-meter";

import { ROOM_PHOTO_TOOL, ROOM_PHOTO_GUIDANCE, type RoomPhotoRequest } from "@/lib/nubo-room-photos";

import { BOOKING_FLOW, BOOKING_HANDOFF_TOOL, inventoryPurpose } from "@/lib/nubo-booking-handoff";
import { loadGuestBookingLink, useGuestBookingPage } from "@/lib/use-guest-booking-page";

import { useCallback, useEffect, useRef, useState } from "react";
import { NuboConciergeKiosk } from "@/components/NuboConciergeKiosk";
import { playNuboCallTones } from "@/lib/nubo-call-tones";
import { loadNuboSessionClockInstruction } from "@/lib/nubo-session-clock";
import {
  NuboQuestionHistory,
  recordNuboQuestion,
} from "@/components/NuboQuestionHistory";
import {
  executeNuboBrowserTool,
  geminiFunctionDeclarations,
  geminiSystemInstruction,
  type FunctionCall,
} from "@/lib/browser-nubo-tools-line";
import { runLocalVoiceCommand } from "@/lib/local-voice-commands";
import { queueNuboArrivalTranscript } from "@/lib/nubo-arrival-alert-client";
import { sendTranscriptToNameAlert } from "@/lib/nubo-name-alert-client";
import { NuboRealtimeEcoGate, type NuboEcoMode } from "@/lib/nubo-realtime-eco";
import { notifyNuboVoicePhase } from "@/lib/nubo-voice-phase";
import { reportNuboKioskSpeech } from "@/lib/nubo-kiosk-language";
import {
  getNuboPersonalityInstruction,
  getNuboVoiceOption,
  type NuboVoiceProfile,
} from "@/lib/nubo-voice-profile";

type ConnectionState = "idle" | "connecting" | "connected" | "error";
export const NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY = "nubo_openai_voice_access_v1";

type RealtimeEvent = {
  type?: string;
  transcript?: string;
  language?: string;
  delta?: string;
  name?: string;
  arguments?: string;
  call_id?: string;
  item_id?: string;
  error?: { message?: string };
  response?: { status?: string };
};

type SinkAudioElement = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

function extractClientSecret(payload: unknown) {
  if (!payload || typeof payload !== "object") return "";
  const value = payload as {
    value?: unknown;
    client_secret?: { value?: unknown };
    clientSecret?: { value?: unknown };
  };

  const candidate =
    value.value ?? value.client_secret?.value ?? value.clientSecret?.value;
  return typeof candidate === "string" ? candidate : "";
}

/**
 * Gemini tool declarations use uppercase schema type names (OBJECT/STRING).
 * OpenAI Realtime expects ordinary JSON Schema (object/string/etc).
 * Normalize the shared allowlisted tool definitions without changing the
 * business-layer approval checks or exposing additional operations.
 */
function toRealtimeJsonSchema(input: unknown): Record<string, unknown> {
  const source =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};

  const type =
    typeof source.type === "string"
      ? source.type.toLowerCase()
      : source.properties
        ? "object"
        : "string";
  const schema: Record<string, unknown> = {
    type: source.nullable === true ? [type, "null"] : type,
  };

  if (typeof source.description === "string") {
    schema.description = source.description;
  }
  if (Array.isArray(source.enum)) {
    schema.enum = source.enum;
  }
  if (Array.isArray(source.required)) {
    schema.required = source.required;
  }
  if (source.properties && typeof source.properties === "object") {
    schema.properties = Object.fromEntries(
      Object.entries(source.properties as Record<string, unknown>).map(
        ([name, definition]) => [name, toRealtimeJsonSchema(definition)],
      ),
    );
  }
  if (source.items) {
    schema.items = toRealtimeJsonSchema(source.items);
  }
  if (typeof source.additionalProperties === "boolean") {
    schema.additionalProperties = source.additionalProperties;
  }
  return schema;
}

function toRealtimeTools() {
  return [...geminiFunctionDeclarations, BOOKING_HANDOFF_TOOL, ROOM_PHOTO_TOOL].map((declaration) => ({
    type: "function" as const,
    name: declaration.name,
    description: declaration.description,
    parameters: toRealtimeJsonSchema(declaration.parameters),
  }));
}

function safeJson(value: unknown) {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return JSON.stringify({ error: "工具結果無法序列化" });
  }
}

function removeStaleNuboAudioOutputs() {
  document
    .querySelectorAll<HTMLAudioElement>('audio[data-nubo-voice-output="true"]')
    .forEach((audio) => {
      audio.pause();
      audio.srcObject = null;
      audio.remove();
    });
}

export function OpenAIRealtimeVoiceConsole({
  profile,
  previewAccess,
}: {
  profile: NuboVoiceProfile;
  previewAccess?: string;
}) {
  const { link: bookingPage, handoff: bookingHandoff, resetLink: resetBookingLink } = useGuestBookingPage();
  const bookingUrlRef = useRef<string | null>(null);
  const [roomPhotoRequest, setRoomPhotoRequest] = useState<RoomPhotoRequest | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const usageRef = useRef<ReturnType<typeof callMeter> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ecoGateRef = useRef<NuboRealtimeEcoGate | null>(null);
  const browsingRoomPhotosRef = useRef(false);
  const onPhotoBrowsingChange = useCallback((open: boolean) => {
    browsingRoomPhotosRef.current = open;
    ecoGateRef.current?.setRoomPhotoBrowsing(open);
  }, []);
  const transcriptBufferRef = useRef("");
  const closingRef = useRef(false);
  const connectGuardRef = useRef(false);
  const callTonePendingRef = useRef(false);
  const connectionEpochRef = useRef(0);
  const [state, setState] = useState<ConnectionState>("idle");
  const [isRinging, setIsRinging] = useState(false);
  const [ecoMode, setEcoMode] = useState<NuboEcoMode>("active");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");
  const [accessCodeDraft, setAccessCodeDraft] = useState("");
  const [accessReady, setAccessReady] = useState(Boolean(previewAccess));

  useEffect(() => {
    setAccessReady(Boolean(previewAccess || window.sessionStorage.getItem(NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY)));
  }, [previewAccess]);

  const saveVoiceAccess = () => {
    const code = accessCodeDraft.trim();
    if (code.length < 20) {
      setError("請輸入 Railway 設定的至少20字元 OpenAI 語音授權碼。");
      return;
    }
    window.sessionStorage.setItem(NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY, code);
    setAccessCodeDraft("");
    setAccessReady(true);
    setError("");
  };

  useEffect(() => {
    if (state === "idle") notifyNuboVoicePhase("idle");
    else if (state === "connecting") notifyNuboVoicePhase("connecting");
    else if (state === "connected") notifyNuboVoicePhase("listening");
    else notifyNuboVoicePhase("error");
  }, [state]);

  const noteEcoActivity = () => {
    ecoGateRef.current?.noteActivity();
  };

  const sendEvent = (event: Record<string, unknown>) => {
    const channel = channelRef.current;
    if (channel?.readyState !== "open") return false;
    channel.send(JSON.stringify(event));
    return true;
  };

  const disconnect = async () => {
    bookingHandoff.reset();
    resetBookingLink();
    callTonePendingRef.current = false;
    setIsRinging(false);
    connectionEpochRef.current += 1;
    connectGuardRef.current = false;
    closingRef.current = true;
    sendEvent({ type: "response.cancel" });
    usageRef.current?.finish("stop");
    usageRef.current = null;
    channelRef.current?.close();
    peerRef.current?.close();
    await ecoGateRef.current?.destroy();
    ecoGateRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
      audioRef.current.remove();
    }
    removeStaleNuboAudioOutputs();
    channelRef.current = null;
    peerRef.current = null;
    streamRef.current = null;
    audioRef.current = null;
    transcriptBufferRef.current = "";
    setEcoMode("active");
    setState("idle");
    setError("");
    notifyNuboVoicePhase("idle");
  };

  useEffect(() => {
    return () => {
      void disconnect();
    };
    // The component is intentionally remounted when the selected profile changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFunctionCall = async (event: RealtimeEvent) => {
    if (!event.name) return;

    noteEcoActivity();

    let args: Record<string, unknown> = {};
    try {
      args = event.arguments ? JSON.parse(event.arguments) : {};
    } catch {
      args = {};
    }

    const epoch = connectionEpochRef.current;
    const callId = event.call_id ?? event.item_id ?? crypto.randomUUID();

    try {
      notifyNuboVoicePhase("thinking");
      const purpose = inventoryPurpose(event.name);
      const revision = purpose || event.name === "pms_lookup_reservation" ? bookingHandoff.invalidate() : 0;
      let result: unknown;
      if (event.name === ROOM_PHOTO_TOOL.name) {
        const floor = bookingHandoff.roomPhotoFloor(args.roomCode);
        setRoomPhotoRequest({ floor });
        result = { ok: true, shown: true, floor };
      } else if (event.name === BOOKING_HANDOFF_TOOL.name) {
        result = bookingHandoff.request(args, bookingUrlRef.current);
      } else if (event.name === "notify_arrival_intent") {
        void executeNuboBrowserTool({ id: callId, name: event.name, args }).catch(() => {
          console.warn("[frontdesk] arrival notification failed");
        });
        result = { notificationStatus: "pending", sent: false };
      } else {
        result = await executeNuboBrowserTool({ id: callId, name: event.name, args } as FunctionCall);
      }
      if (closingRef.current || connectionEpochRef.current !== epoch) return;
      if (event.name === "pms_lookup_reservation" && result && typeof result === "object") {
        bookingHandoff.rememberReservation(revision, result as Record<string, unknown>);
      }
      if (purpose && result && typeof result === "object") {
        result = bookingHandoff.inventory(revision, purpose, args, result as Record<string, unknown>, bookingUrlRef.current);
      }

      sendEvent({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: callId,
          output: safeJson(result),
        },
      });
    } catch (cause) {
      sendEvent({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: callId,
          output: safeJson({
            error:
              cause instanceof Error ? cause.message : "NUBO工具執行失敗",
          }),
        },
      });
    }

    sendEvent({ type: "response.create" });
  };

  const handleRealtimeEvent = (event: RealtimeEvent) => {
    const type = event.type ?? "";

    if (type === "session.created" || type === "session.updated") {
      noteEcoActivity();
      setState("connected");
      setError("");
      notifyNuboVoicePhase("listening");
      return;
    }

    if (type === "output_audio_buffer.started") {
      bookingHandoff.playback(true);
      bookingHandoff.spoken();
    }
    if (type === "output_audio_buffer.cleared") bookingHandoff.interrupt();
    if (type === "output_audio_buffer.stopped" || type === "output_audio_buffer.cleared") bookingHandoff.playback(false);
    if (type === "input_audio_buffer.speech_started") {
      bookingHandoff.guestTurn();
      noteEcoActivity();
      notifyNuboVoicePhase("listening");
      return;
    }

    if (
      type === "conversation.item.input_audio_transcription.completed" &&
      event.transcript?.trim()
    ) {
      noteEcoActivity();
      const text = event.transcript.trim();
      bookingHandoff.guestTranscript(text);
      bookingHandoff.finishGuestSpeech();
      reportNuboKioskSpeech(text, event.language);
      recordNuboQuestion(text);
      setTranscript(text);
      queueNuboArrivalTranscript(text);
      void sendTranscriptToNameAlert(text);
      void runLocalVoiceCommand(text).catch(() => {
        // Realtime conversation continues even if a local shortcut fails.
      });
      return;
    }

    if (
      type === "response.output_audio_transcript.delta" ||
      type === "response.audio_transcript.delta"
    ) {
      noteEcoActivity();
      if (event.delta) {
        bookingHandoff.replyTranscript(event.delta);
        if (audioRef.current && !audioRef.current.paused) bookingHandoff.spoken();
      }
      transcriptBufferRef.current += event.delta ?? "";
      if (transcriptBufferRef.current.trim()) {
        setTranscript(transcriptBufferRef.current.trim());
      }
      notifyNuboVoicePhase("speaking");
      return;
    }

    if (
      type === "response.output_audio_transcript.done" ||
      type === "response.audio_transcript.done"
    ) {
      noteEcoActivity();
      const finalText =
        event.transcript?.trim() || transcriptBufferRef.current.trim();
      if (finalText) setTranscript(finalText);
      transcriptBufferRef.current = "";
      return;
    }

    if (
      type === "response.output_audio.delta" ||
      type === "response.audio.delta" ||
      type === "response.created"
    ) {
      noteEcoActivity();
      notifyNuboVoicePhase("speaking");
      return;
    }

    if (type === "response.function_call_arguments.done") {
      noteEcoActivity();
      void handleFunctionCall(event);
      return;
    }

    if (type === "response.done") {
      if (event.response?.status === "completed") bookingHandoff.endReply();
      else bookingHandoff.guestTurn();
      noteEcoActivity();
      transcriptBufferRef.current = "";
      notifyNuboVoicePhase("listening");
      if (event.response?.status === "failed") {
        setError("語音回覆失敗，請再說一次。");
      }
      return;
    }

    if (type === "error") {
      setError(event.error?.message ?? "即時語音發生錯誤");
      setState("error");
    }
  };

  const connect = async () => {
    if (
      connectGuardRef.current ||
      state === "connecting" ||
      state === "connected"
    ) {
      return;
    }

    const accessCode = previewAccess || window.sessionStorage.getItem(NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY)?.trim() || "";
    if (accessCode.length < 20) {
      setAccessReady(false);
      setError("請先在下方輸入 OpenAI 語音授權碼（非 API Key）。");
      return;
    }

    connectGuardRef.current = true;
    usageRef.current?.finish("superseded");
    usageRef.current = null;
    const epoch = connectionEpochRef.current + 1;
    connectionEpochRef.current = epoch;
    bookingHandoff.reset();
    resetBookingLink();
    bookingUrlRef.current = null;
    void loadGuestBookingLink().then(url => {
      if (connectionEpochRef.current === epoch) bookingUrlRef.current = url;
    });
    closingRef.current = false;
    removeStaleNuboAudioOutputs();
    setEcoMode("active");
    setState("connecting");
    setError("");
    setTranscript("");

    try {
      const [tokenResponse, sessionClockInstruction] = await Promise.all([
        fetch(
          `/api/realtime-token?voice=${encodeURIComponent(profile.voice)}`,
          { cache: "no-store", headers: { "X-Nubo-Voice-Access": accessCode } },
        ),
        loadNuboSessionClockInstruction(),
      ]);
      const tokenPayload = await tokenResponse.json();
      if (!tokenResponse.ok) {
        if (tokenResponse.status === 401 && !previewAccess) {
          window.sessionStorage.removeItem(NUBO_OPENAI_VOICE_ACCESS_STORAGE_KEY);
          setAccessReady(false);
        }
        throw new Error(tokenPayload.error ?? "即時語音憑證建立失敗");
      }
      if (connectionEpochRef.current !== epoch) return;

      const clientSecret = extractClientSecret(tokenPayload);
      if (!clientSecret) throw new Error("即時語音憑證格式不正確");

      const peer = new RTCPeerConnection();
      peerRef.current = peer;

      const remoteAudio = document.createElement("audio") as SinkAudioElement;
      remoteAudio.autoplay = true;
      remoteAudio.volume = 0.7;
      remoteAudio.dataset.nuboVoiceOutput = "true";
      remoteAudio.setAttribute("playsinline", "true");
      remoteAudio.style.display = "none";
      document.body.appendChild(remoteAudio);
      audioRef.current = remoteAudio;

      peer.ontrack = (event) => {
        if (
          closingRef.current ||
          connectionEpochRef.current !== epoch ||
          audioRef.current !== remoteAudio
        ) {
          return;
        }
        remoteAudio.srcObject = event.streams[0];
        void remoteAudio.setSinkId?.("id-multimedia").catch(() => undefined);
        void remoteAudio.play().catch(() => undefined);
      };

      peer.onconnectionstatechange = () => {
        if (closingRef.current || connectionEpochRef.current !== epoch) return;
        if (peer.connectionState === "connected") {
          connectGuardRef.current = false;
          setState("connected");
          setError("");
        } else if (
          peer.connectionState === "failed" ||
          peer.connectionState === "disconnected"
        ) {
          connectGuardRef.current = false;
          if (peer.connectionState === "failed") usageRef.current?.finish("error");
          setState("error");
          setError("即時語音連線中斷，請重新啟動 NUBO。");
        }
      };

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (connectionEpochRef.current !== epoch) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.getAudioTracks().forEach((track) => {
        track.contentHint = "speech";
      });
      streamRef.current = stream;

      const ecoGate = new NuboRealtimeEcoGate((mode) => {
        setEcoMode(mode);
        if (mode === "sleeping") {
          notifyNuboVoicePhase("idle");
        } else if (!closingRef.current) {
          notifyNuboVoicePhase("listening");
        }
      });
      ecoGateRef.current = ecoGate;
      ecoGate.setRoomPhotoBrowsing(browsingRoomPhotosRef.current);
      await ecoGate.attach(peer, stream);
      ecoGate.noteActivity();

      const channel = peer.createDataChannel("oai-events");
      channelRef.current = channel;
      // Only /openai-test passes previewAccess. Do not touch the regular kiosk.
      const meter = previewAccess ? callMeter("realtime", summary => {
        const body = JSON.stringify(summary);
        void fetch("/api/sandbox-voice-usage", {
          method: "POST", keepalive: true, redirect: "error", mode: "same-origin",
          headers: { "Content-Type": "application/json", "X-Nubo-Voice-Access": previewAccess },
          body,
        }).catch(() => undefined);
        console.info("[nubo.sandbox.voice.usage.v1]", { ...summary, ...estimate(summary) });
      }) : null;
      usageRef.current = meter;
      if (meter) channel.addEventListener("close", () => meter.finish("closed"), { once: true });

      // The cloud /api/realtime-token proxy intentionally constructs a minimal
      // session and does not carry browser-provided tools. Register them over
      // the authenticated Realtime data channel as soon as it opens.
      // This gives OpenAI voice the same show_nubo/web/Android tools as Gemini.
      channel.addEventListener("open", () => {
        if (closingRef.current || connectionEpochRef.current !== epoch) return;
        const registered = sendEvent({
          type: "session.update",
          session: {
            type: "realtime",
            tools: toRealtimeTools(),
            tool_choice: "auto",
          },
        });
        if (!registered) {
          setError("NUBO 語音工具註冊失敗，請重新啟動語音。");
        }
      });

      channel.onmessage = (message) => {
        if (connectionEpochRef.current !== epoch) return;
        try {
          const parsed = JSON.parse(message.data);
          meter?.observe(parsed);
          handleRealtimeEvent(parsed);
        } catch {
          // Ignore unknown non-JSON data channel messages.
        }
      };
      channel.onerror = () => {
        if (connectionEpochRef.current !== epoch) return;
        setError("即時語音控制通道異常。");
      };

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);

      const instructions = `${geminiSystemInstruction}\n\n${BOOKING_FLOW}\n\n${ROOM_PHOTO_GUIDANCE}\n\n${getNuboPersonalityInstruction(
        profile.personality, getNuboVoiceOption(profile)?.gender,
      )}\n\n${sessionClockInstruction}`;
      const session = {
        type: "realtime",
        model: "gpt-realtime-2.1-mini",
        instructions,
        output_modalities: ["audio"],
        truncation: {
          type: "retention_ratio",
          retention_ratio: 0.75,
          token_limits: {
            post_instructions: 8000,
          },
        },
        audio: {
          input: {
            transcription: {
              model: "gpt-4o-mini-transcribe",
            },
            noise_reduction: { type: "near_field" },
            turn_detection: {
              type: "semantic_vad",
              create_response: true,
              interrupt_response: true,
            },
          },
          output: {
            voice: profile.voice,
          },
        },
        tools: toRealtimeTools(),
        tool_choice: "auto",
      };

      const form = new FormData();
      form.append(
        "sdp",
        new Blob([offer.sdp ?? ""], { type: "application/sdp" }),
        "offer.sdp",
      );
      form.append(
        "session",
        new Blob([JSON.stringify(session)], { type: "application/json" }),
        "session.json",
      );

      const callResponse = await fetch(
        "https://api.openai.com/v1/realtime/calls",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${clientSecret}` },
          body: form,
        },
      );
      const answerSdp = await callResponse.text();
      if (!callResponse.ok) {
        throw new Error(answerSdp || "即時語音 WebRTC 連線失敗");
      }
      if (connectionEpochRef.current !== epoch) return;

      await peer.setRemoteDescription({ type: "answer", sdp: answerSdp });
      connectGuardRef.current = false;
    } catch (cause) {
      if (connectionEpochRef.current !== epoch) return;
      connectGuardRef.current = false;
      usageRef.current?.finish("error");
      await disconnect();
      setState("error");
      setError(cause instanceof Error ? cause.message : "即時語音啟動失敗");
    }
  };

  const startWithCallTones = async () => {
    if (callTonePendingRef.current || state === "connecting" || state === "connected") return;
    if (!accessReady) {
      await connect();
      return;
    }
    callTonePendingRef.current = true;
    setIsRinging(true);
    setError("");
    try {
      await playNuboCallTones();
      if (callTonePendingRef.current && document.visibilityState === "visible") {
        setIsRinging(false);
        await connect();
      }
    } finally {
      callTonePendingRef.current = false;
      setIsRinging(false);
    }
  };

  return (
    <NuboConciergeKiosk
      state={isRinging ? "ringing" : state}
      transcript={transcript}
      onPhotoBrowsingChange={onPhotoBrowsingChange}
      roomPhotoRequest={roomPhotoRequest}
      getRoomPhotoFloor={() => bookingHandoff.roomPhotoFloor()}
      bookingUrl={bookingPage.url}
      bookingBlocked={bookingPage.blocked}
      onBookingClick={() => bookingHandoff.manual(bookingPage.url)}
      sleeping={ecoMode === "sleeping"}
      onToggleCall={() => void (state === "connected" ? disconnect() : startWithCallTones())}
    >
      {!accessReady ? (
        <div className="voice-transcript">
          <label htmlFor="nubo-openai-access">OpenAI 語音私人授權碼（不是 API Key）</label>
          <input
            id="nubo-openai-access"
            type="password"
            autoComplete="off"
            value={accessCodeDraft}
            onChange={(event) => setAccessCodeDraft(event.target.value)}
            placeholder="輸入 Railway 設定的至少20字元授權碼"
            style={{ display: "block", width: "100%", padding: 10, marginTop: 8, marginBottom: 8 }}
          />
          <button className="secondary" type="button" onClick={saveVoiceAccess}>本次使用授權</button>
        </div>
      ) : null}
      {error ? <div className="error" role="alert">{error}</div> : null}
      <NuboQuestionHistory />
    </NuboConciergeKiosk>
  );
}

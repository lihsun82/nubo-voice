"use client";

import { roomYouTube } from "@/lib/nubo-room-youtube";

import { ROOM_PHOTO_TOOL, ROOM_PHOTO_GUIDANCE, type RoomPhotoRequest } from "@/lib/nubo-room-photos";

import { BOOKING_FLOW, BOOKING_HANDOFF_TOOL, inventoryPurpose } from "@/lib/nubo-booking-handoff";
import { loadGuestBookingLink, useGuestBookingPage } from "@/lib/use-guest-booking-page";

import { useCallback, useEffect, useRef, useState } from "react";
import { reportRoomVoiceFailure, type RoomVoiceFailure } from "@/lib/nubo-room-voice-status";
import { NuboConciergeKiosk } from "@/components/NuboConciergeKiosk";
import { playNuboCallTones } from "@/lib/nubo-call-tones";
import { loadNuboSessionClockInstruction } from "@/lib/nubo-session-clock";
import {
  recordNuboConnection,
  recordNuboQuestion,
} from "@/components/NuboQuestionHistory";
import {
  executeNuboBrowserTool,
  geminiFunctionDeclarations,
  geminiSystemInstruction,
  type FunctionCall,
} from "@/lib/browser-nubo-tools-line";
import { getNuboGuestConfigSnapshot } from "@/lib/nubo-guest-features";
import { isKioskTool, KIOSK_MAP_TOOL } from "@/lib/nubo-kiosk-session";
import { queueNuboArrivalTranscript } from "@/lib/nubo-arrival-alert-client";
import { sendTranscriptToNameAlert } from "@/lib/nubo-name-alert-client";
import { NuboRealtimeEcoGate, type NuboEcoMode } from "@/lib/nubo-realtime-eco";
import { notifyNuboVoicePhase } from "@/lib/nubo-voice-phase";
import { NUBO_KIOSK_GREETINGS, reportNuboKioskSpeech, type NuboKioskLanguage } from "@/lib/nubo-kiosk-language";
import {
  getNuboPersonalityInstruction,
  getNuboVoiceOption,
  type NuboVoiceProfile,
} from "@/lib/nubo-voice-profile";

type ConnectionState = "idle" | "connecting" | "connected" | "error";

type RealtimeEvent = {
  type?: string;
  transcript?: string;
  language?: string;
  delta?: string;
  name?: string;
  arguments?: string;
  call_id?: string;
  item_id?: string;
  error?: { code?: string; event_id?: string; param?: string };
  response?: { status?: string };
  session?: { audio?: { output?: { voice?: string | { id?: string } } } };
};

type SinkAudioElement = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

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

// Room callers have the kiosk's permissions, never the private console's.
// Check again at execution time so a stale or unadvertised tool cannot run.
function canUseRoomTool(name: string) {
  const { musicEnabled, room } = getNuboGuestConfigSnapshot();
  if (name === "google_home_light" && !room?.lightEnabled) return false;
  if (name === "get_weather" && !room?.weatherEnabled) return false;
  return isKioskTool(name, musicEnabled);
}

function toRealtimeTools() {
  const guestTools = geminiFunctionDeclarations
    .filter(tool => canUseRoomTool(tool.name))
    .map(tool => tool.name === KIOSK_MAP_TOOL.name ? KIOSK_MAP_TOOL : tool);
  return [...guestTools, BOOKING_HANDOFF_TOOL, ROOM_PHOTO_TOOL].map((declaration) => ({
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
  postOffer,
}: {
  profile: NuboVoiceProfile;
  postOffer: (sdp: string, session: string) => Promise<Response>;
}) {
  const { link: bookingPage, handoff: bookingHandoff, resetLink: resetBookingLink } = useGuestBookingPage();
  const bookingUrlRef = useRef<string | null>(null);
  const [roomPhotoRequest, setRoomPhotoRequest] = useState<RoomPhotoRequest | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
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
  const startupTimer = useRef<number | undefined>(undefined);
  const disconnectTimer = useRef<number | undefined>(undefined);
  const [state, setState] = useState<ConnectionState>("idle");
  const [isRinging, setIsRinging] = useState(false);
  const [ecoMode, setEcoMode] = useState<NuboEcoMode>("active");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");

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
    try {
      channel.send(JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  };

  const disconnect = (failure?: string) => {
    window.clearTimeout(startupTimer.current);
    window.clearTimeout(disconnectTimer.current);
    disconnectTimer.current = undefined;
    bookingHandoff.reset();
    resetBookingLink();
    callTonePendingRef.current = false;
    setIsRinging(false);
    connectionEpochRef.current += 1;
    connectGuardRef.current = false;
    closingRef.current = true;
    sendEvent({ type: "response.cancel" });
    channelRef.current?.close();
    peerRef.current?.close();
    // Release this call's microphone synchronously, even if the audio
    // context closes later or the guest immediately starts a new call.
    streamRef.current?.getTracks().forEach((track) => track.stop());
    void ecoGateRef.current?.destroy().catch(() => undefined);
    ecoGateRef.current = null;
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
    setState(failure ? "error" : "idle");
    setError(failure ?? "");
    notifyNuboVoicePhase(failure ? "error" : "idle");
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
      } else if (!canUseRoomTool(event.name) || (event.name === KIOSK_MAP_TOOL.name && args.app !== "maps")) {
        result = { ok: false, error: "tool_unavailable" };
      } else if (getNuboGuestConfigSnapshot().room && (event.name === "open_youtube" || event.name === "control_youtube")) {
        result = await roomYouTube(event.name, args);
      } else if (event.name === "google_home_light") {
        // Never let a guest select a different room or device by voice.
        result = args.action === "on" || args.action === "off"
          ? await executeNuboBrowserTool({ id: callId, name: event.name, args: { action: args.action } })
          : { ok: false, error: "invalid_action" };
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
      if (closingRef.current || connectionEpochRef.current !== epoch) return;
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

    if (type === "session.created") recordNuboConnection();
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
      setError("");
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
  };

  const connect = async (language: NuboKioskLanguage) => {
    if (
      connectGuardRef.current ||
      state === "connecting" ||
      state === "connected"
    ) {
      return;
    }

    connectGuardRef.current = true;
    const epoch = connectionEpochRef.current + 1;
    connectionEpochRef.current = epoch;
    let stage: RoomVoiceFailure = "offer";
    const current = () => connectionEpochRef.current === epoch && !closingRef.current;
    const fail = (reason: RoomVoiceFailure, message = "語音未接通，請再按一次「點我說話」。") => {
      if (!current()) return;
      disconnect(message);
      reportRoomVoiceFailure(reason);
    };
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
      const sessionClockInstruction = await loadNuboSessionClockInstruction();
      if (connectionEpochRef.current !== epoch) return;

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
        remoteAudio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        void remoteAudio.setSinkId?.("id-multimedia").catch(() => undefined);
        void remoteAudio.play().catch((cause) => {
          if (cause?.name === "NotAllowedError" || cause?.name === "NotSupportedError") {
            fail("playback_blocked", "無法播放語音，請再按一次「點我說話」。");
          }
        });
      };

      peer.onconnectionstatechange = () => {
        if (!current()) return;
        if (peer.connectionState === "connected") {
          window.clearTimeout(disconnectTimer.current);
          disconnectTimer.current = undefined;
          // A transport alone is not a ready Realtime session.
        } else if (peer.connectionState === "disconnected" && disconnectTimer.current === undefined) {
          // The same peer can recover after a short Wi-Fi interruption.
          disconnectTimer.current = window.setTimeout(() => {
            if (!current()) return;
            disconnectTimer.current = undefined;
            if (peer.connectionState !== "connected") fail("rtc_failed");
          }, 3000);
        } else if (peer.connectionState === "failed" || peer.connectionState === "closed") {
          fail("rtc_failed");
        }
      };

      stage = "mic";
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
      if (!current()) {
        void ecoGate.destroy();
        return;
      }
      ecoGate.noteActivity();
      stage = "offer";

      const channel = peer.createDataChannel("oai-events");
      channelRef.current = channel;

      // The cloud /api/realtime-token proxy intentionally constructs a minimal
      // session and does not carry browser-provided tools. Register them over
      // the authenticated Realtime data channel as soon as it opens.
      // This gives OpenAI voice the same show_nubo/web/Android tools as Gemini.
      channel.addEventListener("open", () => {
        if (closingRef.current || connectionEpochRef.current !== epoch) return;
        const registered = sendEvent({
          type: "session.update",
          event_id: "nubo_tools",
          session: {
            type: "realtime",
            tools: toRealtimeTools(),
            tool_choice: "auto",
          },
        });
        if (!registered) fail("tools_rejected");
      });

      // The server pins the saved voice in the offer. A tool update is
      // independent of the opening, which uses no tools. Never greet over a
      // guest who started talking or request a second opening on a later ACK.
      let greetingPending = true;
      let awaitingGreeting = false;
      let sessionReady = false;
      channel.onmessage = (message) => {
        if (!current()) return;
        let event: RealtimeEvent;
        try {
          event = JSON.parse(message.data);
        } catch {
          return;
        }
        if (!event?.type) return;
        if (event.type === "error") {
          const { code, event_id, param } = event.error ?? {};
          // A rejected turn/cancel or optional tuning update doesn't mean
          // the peer went away. Never replay a turn or a hotel operation.
          if (code === "conversation_already_has_active_response" || code === "response_cancel_not_active" ||
              code === "input_audio_buffer_commit_empty" || event_id === "nubo_tuning") return;
          if (event_id === "nubo_tools" || param?.startsWith("session.tools")) {
            fail("tools_rejected", "客房服務連線失敗，請再按一次「點我說話」。");
          } else if (event_id === "nubo_greeting") {
            fail("greeting_rejected");
          } else {
            fail("session_error");
          }
          return;
        }
        const sessionEvent = event.type === "session.created" || event.type === "session.updated";
        if (sessionEvent) {
          const voice = event.session?.audio?.output?.voice;
          const actual = typeof voice === "string" ? voice : voice?.id;
          if (voice != null && actual !== profile.voice) {
            fail("voice_mismatch", "語音設定已更新，請重新開啟首頁。");
            return;
          }
          if (!sessionReady) {
            sessionReady = true;
            window.clearTimeout(startupTimer.current);
          }
        }
        if (event.type === "input_audio_buffer.speech_started" || event.type === "response.created") {
          greetingPending = false;
        }
        if (event.type === "input_audio_buffer.speech_started" || event.type === "output_audio_buffer.started" ||
            event.type === "response.output_audio.delta" || event.type === "response.audio.delta" ||
            event.type === "response.output_audio_transcript.delta" || event.type === "response.audio_transcript.delta") {
          if (awaitingGreeting) window.clearTimeout(startupTimer.current);
          awaitingGreeting = false;
          greetingPending = false;
        }
        if (awaitingGreeting && event.type === "response.done" && event.response?.status === "failed") {
          fail("reply_failed");
          return;
        }
        handleRealtimeEvent(event);
        if (greetingPending && sessionEvent) {
          greetingPending = false;
          awaitingGreeting = true;
          startupTimer.current = window.setTimeout(() => fail("greeting_timeout"), 9000);
          if (!sendEvent({
            type: "response.create",
            event_id: "nubo_greeting",
            response: {
              tool_choice: "none",
              instructions: language === "nan" ? "Greet once in natural Taiwanese Hokkien (台語), introducing yourself as NUBO at 新寶智慧酒店." : `Say exactly this greeting once, without adding any words: ${NUBO_KIOSK_GREETINGS[language]}`,
            },
          })) fail("channel_closed");
        }
      };
      channel.onerror = channel.onclose = () => fail("channel_closed");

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

      if (connectionEpochRef.current !== epoch) return;
      const callResponse = await postOffer(offer.sdp ?? "", JSON.stringify(session));
      if (!current()) return;
      if (!callResponse.ok) {
        // Never surface a browser exception or an upstream error body.
        if (callResponse.status === 409) fail("voice_mismatch", "語音設定已更新，請重新開啟首頁。");
        else if (callResponse.status === 429) fail("offer", "請稍候再試。");
        else fail("offer", "語音服務暫時無法使用，請聯絡櫃檯。");
        return;
      }
      stage = "answer";
      const answerSdp = await callResponse.text();
      if (!current()) return;
      startupTimer.current = window.setTimeout(() => fail("rtc_timeout"), 10000);
      await peer.setRemoteDescription({ type: "answer", sdp: answerSdp });
      if (current()) connectGuardRef.current = false;
    } catch {
      if (stage === "mic") fail("mic", "無法使用麥克風，請聯絡櫃檯。");
      else fail(stage);
    }
  };

  const startWithCallTones = async (language: NuboKioskLanguage) => {
    if (callTonePendingRef.current || state === "connecting" || state === "connected") return;
    callTonePendingRef.current = true;
    setIsRinging(true);
    setError("");
    try {
      await playNuboCallTones();
      if (callTonePendingRef.current && document.visibilityState === "visible") {
        setIsRinging(false);
        await connect(language);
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
      callError={error}
      error={state === "error" ? undefined : error}
      onPhotoBrowsingChange={onPhotoBrowsingChange}
      roomPhotoRequest={roomPhotoRequest}
      getRoomPhotoFloor={() => bookingHandoff.roomPhotoFloor()}
      blockedBookingUrl={bookingPage.blocked ? bookingPage.url : undefined}
      onBookingClick={(url) => bookingHandoff.manual(url)}
      sleeping={ecoMode === "sleeping"}
      onMusicHangup={() => disconnect()}
      onToggleCall={(language) => void (state === "connected" ? disconnect() : startWithCallTones(language))}
    >
    </NuboConciergeKiosk>
  );
}

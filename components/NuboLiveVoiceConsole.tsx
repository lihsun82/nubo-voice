"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NuboConciergeKiosk } from "@/components/NuboConciergeKiosk";
import { NuboQuestionHistory, recordNuboQuestion } from "@/components/NuboQuestionHistory";
import { executeNuboBrowserTool } from "@/lib/browser-nubo-tools-line";
import { getNuboGuestConfigSnapshot } from "@/lib/nubo-guest-features";
import { readGuestGuide } from "@/lib/nubo-kiosk-session";
import { reportNuboKioskSpeech, type NuboKioskLanguage } from "@/lib/nubo-kiosk-language";
import { liveDisplayLanguage, liveReplyLanguage } from "@/lib/nubo-live-language";
import { isLiveFarewell } from "@/lib/nubo-live-farewell";
import { startLiveCall } from "@/lib/nubo-live-connection";
import { webVoiceTools } from "@/lib/nubo-live-tools";
import { notifyNuboVoicePhase } from "@/lib/nubo-voice-phase";
import { loadGuestBookingLink, useGuestBookingPage } from "@/lib/use-guest-booking-page";
import { stayRequest, stayAnswer } from "@/lib/nubo-live-stay";
import { showNearby } from "@/lib/nubo-live-nearby";
import { inventoryPurpose } from "@/lib/nubo-booking-handoff";
import type { RoomPhotoRequest } from "@/lib/nubo-room-photos";
import { reportRoomVoiceFailure } from "@/lib/nubo-room-voice-status";

type Props = { room: string | null; onBackup: () => void };
const actionStyle: React.CSSProperties = {
  position: "fixed", zIndex: 105, bottom: "max(28px,env(safe-area-inset-bottom))",
  left: "50%", transform: "translateX(-50%)", background: "#132b48", color: "#fff",
  padding: "14px 20px", border: "1px solid #a7f3e8", borderRadius: 16, width: "max-content",
};

export function NuboLiveVoiceConsole({ room, onBackup }: Props) {
  const { handoff, link, resetLink } = useGuestBookingPage();
  const [state, setState] = useState<"idle" | "ringing" | "connecting" | "connected" | "error">("idle");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [backup, setBackup] = useState(false);
  const [photo, setPhoto] = useState<RoomPhotoRequest | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const active = useRef<(() => void) | null>(null);
  const liveCall = useRef<ReturnType<typeof startLiveCall> | null>(null);
  const browsing = useRef(false);
  const browse = useCallback((open: boolean) => { browsing.current = open; }, []);

  useEffect(() => {
    const end = () => active.current?.();
    const visibility = () => { if (document.hidden) end(); };
    window.addEventListener("pagehide", end);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pagehide", end);
      document.removeEventListener("visibilitychange", visibility);
      end();
    };
  }, []);

  function toggle(language: NuboKioskLanguage) {
    if (active.current) return active.current();
    const player = audio.current;
    if (!player) return;
    setBackup(false);
    setBlocked(false);
    setError("");
    setTranscript("");
    setState("ringing");
    notifyNuboVoicePhase("connecting");
    let lastSpeaker = "";
    let words = "";
    let lastDelta = 0;
    let flushTimer: number | undefined;
    let stopping = false;
    // GPT-Live can interleave both speakers. Only reset the guest buffer
    // after a quiet interval, so a partial "再見" can still become a question.
    let guestPhrase = "";
    let farewellTimer: number | undefined;
    function checkFarewell(delta: string) {
      guestPhrase = (guestPhrase + delta).slice(0, 97);
      clearTimeout(farewellTimer);
      farewellTimer = window.setTimeout(() => {
        const goodbye = isLiveFarewell(guestPhrase);
        guestPhrase = "";
        if (goodbye && !stopping) active.current?.();
      }, 1200);
    }

    const bookingLink = loadGuestBookingLink();
    const recentAlerts = new Map<string, number>();

    function flush() {
      clearTimeout(flushTimer);
      if (stopping) return;
      if (lastSpeaker === "guest" && words.trim()) {
        handoff.finishGuestSpeech();
        recordNuboQuestion(words.trim());
      } else if (lastSpeaker === "assistant") {
        handoff.endReply();
        handoff.playback(false);
        notifyNuboVoicePhase("listening");
      }
      lastSpeaker = "";
      words = "";
    }

    const stop = startLiveCall({
      player, room, language, browsing: () => browsing.current,
      connecting() { setState("connecting"); },
      connected() {
        setState("connected");
        notifyNuboVoicePhase("listening");
      },
      blocked() { setBlocked(true); },
      caption(speaker, delta) {
        if (stopping) return;
        if (speaker !== lastSpeaker || Date.now() - lastDelta > 1600) {
          if (lastSpeaker === "assistant" && speaker === "guest") handoff.interrupt();
          flush();
          if (speaker === "guest") handoff.guestTurn();
          else handoff.playback(true);
        }
        lastDelta = Date.now();
        lastSpeaker = speaker;
        words = (words + delta).slice(-1600);
        setTranscript(words);
        if (speaker === "guest") {
          checkFarewell(delta);
          // Update on clear fragments. Keep the question/history flush timer independent.
          const reply = liveReplyLanguage(words);
          if (reply) reportNuboKioskSpeech(words, undefined, liveDisplayLanguage(reply));
          handoff.guestTranscript(words);
          notifyNuboVoicePhase("listening");
        } else {
          handoff.replyTranscript(delta);
          if (!player.paused) handoff.spoken();
          notifyNuboVoicePhase("speaking");
        }
        clearTimeout(flushTimer);
        flushTimer = window.setTimeout(flush, speaker === "guest" ? 1200 : 1450);
      },
      async execute(name, args, id) {
        if (stopping) return { ok: false };
        const current = getNuboGuestConfigSnapshot().room;
        if ((current?.roomNumber ?? null) !== room) return { ok: false, error: "room_changed" };
        const definition = webVoiceTools(current).find(tool => tool.name === name);
        if (!definition || definition.parameters.required.some(key => args[key] == null) ||
            Object.keys(args).some(key => !Object.hasOwn(definition.parameters.properties, key))) {
          return { ok: false, error: "tool_unavailable" };
        }
        if (name === "search_nearby") return showNearby(args.query, args.location);
        if (name === "get_guest_guide") return readGuestGuide(args.topic);
        if (name === "show_room_photos") {
          const floor = handoff.roomPhotoFloor(args.roomCode);
          setPhoto({ floor });
          return { ok: true, shown: true, floor };
        }
        if (name === "open_mobile_app" && args.app !== "maps") return { ok: false };
        if (name === "google_home_light" && args.action !== "on" && args.action !== "off") return { ok: false };
        if (name === "guest_service_alert" || name === "notify_arrival_intent") {
          if (name === "guest_service_alert" && room) args = { ...args, roomNumber: room };
          const key = name + String(args.issue ?? args.transcript ?? "").replace(/\s/g, "");
          if (Date.now() - (recentAlerts.get(key) ?? 0) < 30_000) return { ok: false, duplicate: true };
          recentAlerts.set(key, Date.now());
        }
        const purpose = inventoryPurpose(name);
        const revision = purpose || name === "pms_lookup_reservation" ? handoff.invalidate() : 0;
        if (name === "guide_guest_booking") {
          const url = await bookingLink;
          return stopping ? { ok: false } : handoff.request(args, url);
        }
        const stay = purpose === "stay" ? stayRequest(args) : null;
        if (purpose === "stay" && !stay) return { ok: false, inventoryConfirmed: false,
          message: "請只確認缺少或互相矛盾的入住日、住幾晚或退房日及每房成人數，不可猜測。" };
        if (stay) args = stay.args;
        const result = await executeNuboBrowserTool({ id, name, args });
        if (stopping) return { ok: false };
        if (result && typeof result === "object") {
          if (name === "pms_lookup_reservation") handoff.rememberReservation(revision, result);
          if (purpose) {
            const url = await bookingLink;
            if (!stopping) {
              const reply = handoff.inventory(revision, purpose, args, result, url);
              return stay ? stayAnswer(stay, reply) : reply;
            }
          }
        }
        return result;
      },
      finished(message, useBackup) {
        stopping = true;
        clearTimeout(farewellTimer);
        clearTimeout(flushTimer);
        active.current = null;
        liveCall.current = null;
        handoff.reset();
        resetLink();
        setBlocked(false);
        setPhoto(null);
        setTranscript("");
        setError(message || "");
        setBackup(Boolean(useBackup));
        setState(message ? "error" : "idle");
        notifyNuboVoicePhase(message ? "error" : "idle");
        if (room && message) reportRoomVoiceFailure(useBackup ? "rtc_failed" : "session_error");
      },
    });
    liveCall.current = stop;
    active.current = () => {
      stopping = true;
      clearTimeout(farewellTimer);
      clearTimeout(flushTimer);
      handoff.reset();
      stop();
    };
  }

  return <div data-nubo-web-call="live" style={{ display: "contents" }}>
    <NuboConciergeKiosk state={state} transcript={transcript} callError={error} canCancelDial
      onLanguageChange={choice => liveCall.current?.chooseLanguage(choice) ?? Promise.resolve(false)}
      onToggleCall={toggle} roomPhotoRequest={photo} onPhotoBrowsingChange={browse}
      blockedBookingUrl={link.blocked ? link.url : undefined} onBookingClick={url => handoff.manual(url)}
      getRoomPhotoFloor={() => handoff.roomPhotoFloor()}>
      <NuboQuestionHistory />
    </NuboConciergeKiosk>
    <audio autoPlay hidden ref={audio} />
    {blocked && <button type="button" style={actionStyle} onClick={() => {
      void audio.current?.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    }}>開啟通話聲音</button>}
    {backup && <button type="button" style={actionStyle} onClick={onBackup}>切換至原有聲線</button>}
  </div>;
}

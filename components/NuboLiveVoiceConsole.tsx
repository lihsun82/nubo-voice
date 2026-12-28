"use client";
import { startStaffSession, trackStaffTurn, staffTool } from "@/lib/nubo-staff-client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DeskGaze } from "@/lib/nubo-desk-gaze";
import { LockedVision } from "@/lib/desk-vision22";
import type { VisionSettings } from "@/lib/nubo-vision-settings";
import { DeskMicrophone } from "@/lib/nubo-desk-microphone";
import { DeskSpeech, type DeskFace, type DeskMicMode, type GateStatus } from "@/lib/nubo-desk-speech";
import { NuboDeskMicControl } from "@/components/NuboDeskMicControl";
import { NuboConciergeKiosk } from "@/components/NuboConciergeKiosk";
import { recordNuboConnection, recordNuboQuestion, recordDeskQuiet, recordDeskSuppression } from "@/components/NuboQuestionHistory";
import { DeskCallPresence, FaceWakeGate } from "@/lib/nubo-face-wake-gate";
import { executeNuboBrowserTool } from "@/lib/browser-nubo-tools-line";
import { getNuboGuestConfigSnapshot } from "@/lib/nubo-guest-features";
import { readGuestGuide } from "@/lib/nubo-kiosk-session";
import { getNuboKioskLanguage, reportNuboKioskSpeech, useNuboKioskLanguage, type NuboKioskLanguage } from "@/lib/nubo-kiosk-language";
import { deskAvatarDefaults } from "@/lib/nubo-desk-avatar";
import type { DeskAvatarFeed } from "@/lib/nubo-v5-timing";
import { NuboDeskFaceWake } from "@/components/NuboDeskFaceWake";
import { liveDisplayLanguage, liveReplyLanguage } from "@/lib/nubo-live-language";
import { createLiveFarewellGate } from "@/lib/nubo-live-farewell";
import { prepareInstantAudio, preloadInstantAudio, type InstantAudio } from "@/lib/nubo-instant-opening";
import { languageClock } from "@/lib/nubo-live-playback";
import { startLiveCall } from "@/lib/nubo-live-connection";
import { roomHasMusic, roomYouTube } from "@/lib/nubo-room-youtube";
import { roomMusicTurn } from "@/lib/nubo-room-music-turn";
import { executeRoomLight } from "@/lib/nubo-live-light";
import { webVoiceTools } from "@/lib/nubo-live-tools";
import { notifyNuboVoicePhase, syncNuboLivePlaybackPhase } from "@/lib/nubo-voice-phase";
import { loadGuestBookingLink, useGuestBookingPage } from "@/lib/use-guest-booking-page";
import { stayRequest, stayAnswer } from "@/lib/nubo-live-stay";
import { showNearby } from "@/lib/nubo-live-nearby";
import { inventoryPurpose } from "@/lib/nubo-booking-handoff";
import type { RoomPhotoRequest } from "@/lib/nubo-room-photos";
import { reportRoomVoiceFailure } from "@/lib/nubo-room-voice-status";

type Props = { room: string | null; onBackup: () => void; deskFaceAutoWakeEnabled?: boolean };
const actionStyle: React.CSSProperties = {
  position: "fixed", zIndex: 105, bottom: "max(28px,env(safe-area-inset-bottom))",
  left: "50%", transform: "translateX(-50%)", background: "#132b48", color: "#fff",
  padding: "14px 20px", border: "1px solid #a7f3e8", borderRadius: 16, width: "max-content",
};

export function NuboLiveVoiceConsole({ room, onBackup, deskFaceAutoWakeEnabled = false }: Props) {
  const { handoff, link, resetLink } = useGuestBookingPage();
  const [state, setState] = useState<"idle" | "ringing" | "connecting" | "connected" | "error">("idle");
  const [transcript, setTranscript] = useState("");
  const [guestCaption, setGuestCaption] = useState(false);
  const [timing, setTiming] = useState("");
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [backup, setBackup] = useState(false);
  const [photo, setPhoto] = useState<RoomPhotoRequest | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const avatar = useRef<DeskAvatarFeed | null>(null);
  const preferences = useRef(deskAvatarDefaults);
  const mic = useRef<DeskMicrophone | null>(null);
  const nextVision = useRef<VisionSettings|null>(null);
  const nextMode = useRef<DeskMicMode | null>(null);
  const [camNote,setCamNote]=useState("");
  const [micStatus, setMicStatus] = useState<GateStatus>("waiting");
  const manualDeskEnd = useRef(false);
  const [deskHangups, setDeskHangups] = useState(0);
  const [gaze] = useState(() => new DeskGaze());
  const [deskGate] = useState(() => new FaceWakeGate());
  const [deskPresence] = useState(() => new DeskCallPresence());
  const isDesk = deskFaceAutoWakeEnabled && room === null;
  const instant = useRef<InstantAudio | undefined>(undefined);
  const {voiceLanguage,preference} = useNuboKioskLanguage();
  const paired = isDesk || room !== null;
  useEffect(() => {
    if (!paired) return;
    const audio = prepareInstantAudio();
    instant.current = audio;
    return () => {
      instant.current = undefined;
      if (audio) void audio.ctx.close().catch(()=>{});
    };
  }, [paired]);
  useEffect(() => {
    if (isDesk && preference === "auto") void preloadInstantAudio(voiceLanguage).catch(()=>{});
  }, [isDesk,voiceLanguage,preference]);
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

  function toggle(language: NuboKioskLanguage, autoWake = false, faces:DeskFace[] = [], roomWake = false, takeMic?:()=>MediaStream|undefined) {
    if (roomWake) {
      const config=getNuboGuestConfigSnapshot();
      if (!room || config.room?.roomNumber!==room || !config.roomWakeEnabled || document.hidden || active.current) return;
    } else if (autoWake && (active.current || document.hidden || room !== null || !deskFaceAutoWakeEnabled)) return;
    if (active.current) return active.current();
    const player = audio.current;
    if (!player) return;
    const mode = isDesk ? nextMode.current : "normal";
    if (mode === null) {
      setState("error");
      setError("尚未取得櫃檯收音設定，請稍後再試。");
      return;
    }
    // Take a fresh settings snapshot for each desk call. A later admin edit
    // may affect the next call, never the conversation in progress.
    const vision = isDesk ? nextVision.current : null;
    const speech = vision ? new LockedVision(faces,vision.sensitivity)
      : mode==="normal" ? null : new DeskSpeech(mode,faces);
    const guard = speech ? new DeskMicrophone(speech,setMicStatus,!!vision) : null;
    if(isDesk && guard && vision){
      const version=new URLSearchParams(window.location.search).get("vision");
      const cam=version!=="22";
      guard.relay=cam && version!=="221";
      guard.mask=guard.relay && version!=="222";
      guard.assist=guard.replyFix=guard.mask && version!=="223";
      guard.independent=guard.assist && version!=="225";
      setCamNote(cam?"迎賓後載入 · 本機比對，掛斷清除":"");
      if(cam)guard.camReport=note=>{if(mic.current===guard)setCamNote(note);};
    }
    mic.current = guard;
    setMicStatus("waiting");
    avatar.current?.reset();
    setBackup(false);
    setBlocked(false);
    setError("");
    setTranscript("");
    setGuestCaption(false);
    const timingEnabled = new URLSearchParams(window.location.search).get("voiceTiming") === "1";
    setTiming(timingEnabled ? "回應計時中" : "");
    const started = performance.now();
    const languageTime=timingEnabled ? languageClock() : undefined;
    let languageLabel="";
    let lastCaptionEnd=-Infinity;
    let languageWords="";
    let firstSound = 0;
    let samples = 0;
    let playing = false;
    setState(autoWake ? "connecting" : "ringing");
    notifyNuboVoicePhase("connecting");
    let lastSpeaker = "";
    let words = "";
    let lastDelta = 0;
    let flushTimer: number | undefined;
    let stopping = false;
    let connected = false;
    let heard = false;
    const faceCall = isDesk && autoWake;
    const farewell = createLiveFarewellGate(() => {
      if (!stopping) active.current?.();
    });

    const music=roomMusicTurn(()=>roomHasMusic(room) && !stopping,
      ({name,args})=>roomYouTube(name,args));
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
        if (!playing) handoff.playback(false);
      }
      lastSpeaker = "";
      words = "";
    }

    const flushLastQuestion = () => {
      if(lastSpeaker==="guest" && words.trim()) recordNuboQuestion(words);
      lastSpeaker=""; words="";
    };
    if(guard?.relay)guard.onTransfer=()=>{
      clearTimeout(flushTimer);flushLastQuestion();startStaffSession(true);handoff.reset();resetLink();
      setTranscript("");setPhoto(null);languageWords="";languageTime?.reset();
    };
    const pilot = room==="201" && getNuboGuestConfigSnapshot().room?.roomNumber===room &&
      getNuboGuestConfigSnapshot().roomWakeEnabled && getNuboGuestConfigSnapshot().wake201;
    const stop = startLiveCall({
      deskPresence: isDesk ? deskPresence : undefined,
      player, room, language, autoWake, deskMic: guard ?? undefined, deskVision: !!vision, browsing: () => browsing.current,
      deskInterrupt: guard ? () => {
        if(stopping)return;
        handoff.interrupt();
        avatar.current?.guest();
        setTranscript("");
        if(lastSpeaker==="assistant") {
          clearTimeout(flushTimer);
          words="";lastSpeaker="";
        }
      } : undefined,
      selectedLanguage: getNuboKioskLanguage().preference === language,
      instant:instant.current, wakeMic:roomWake ? takeMic?.() : undefined,
      openingText(text) {
        if(stopping) return;
        if (!lastSpeaker) setTranscript(text);
      },
      openingLevel(level) {
        if(stopping) return;
        if(!firstSound && level > .005) {
          firstSound = Math.round(performance.now()-started);
          if(timingEnabled) setTiming("本機問候開始 · " + firstSound + " 毫秒");
        }
        avatar.current?.opening?.(level);
      },
      connecting() { setState("connecting"); },
      connected() {
        connected = true;
        if(timingEnabled && !samples)
          setTiming((firstSound ? "本機問候 " + firstSound + " 毫秒 · " : "") +
            "接通 " + Math.round(performance.now()-started) + " 毫秒");
        recordNuboConnection(pilot ? (roomWake ? "voice" : "button") : undefined,
          isDesk ? (faceCall ? "face" : "button") : room ? (roomWake ? "voice" : "button") : undefined, isDesk);
        setState("connected");
        syncNuboLivePlaybackPhase(false);
      },
      playback(active) {
        if (stopping) return;
        playing = active;
        if(active)guard?.beginCam();
        syncNuboLivePlaybackPhase(active);
        // The existing booking handoff still needs the end of the transcript
        // AND the end of audible playback. A pause alone must not open a page.
        if (active) {
          languageTime?.reset();
          handoff.playback(true);
          handoff.spoken();
        } else if (lastSpeaker !== "assistant") handoff.playback(false);
      },
      inputLevel:languageTime?.sample,
      timing: timingEnabled ? ms => {
        if (stopping) return;
        const value = ms === "overlap" ? "可能重疊" : "約 " + (ms / 1000).toFixed(1) + " 秒";
        setTiming(languageLabel + "第 " + (++samples) + " 次回應 · " + value);
        languageLabel="";
      } : undefined,
      restored() { setBlocked(false); },
      blocked() { setBlocked(true); },
      remoteLevel: isDesk || room !== null ? (level, playable) => {
        if(playable && level!==undefined && level>=.006)guard?.beginCam();
        avatar.current?.level(level,playable);
      } : undefined,
      caption(speaker, delta, startMs, endMs) {
        if (stopping) return;
        if (speaker === "assistant") avatar.current?.segment(delta,startMs,endMs);
        else avatar.current?.guest();
        if (speaker !== lastSpeaker || Date.now() - lastDelta > 1600) {
          if (lastSpeaker === "assistant" && speaker === "guest") handoff.interrupt();
          flush();
          if (speaker === "guest") handoff.guestTurn();
          else handoff.playback(true);
        }
        lastDelta = Date.now();
        lastSpeaker = speaker;
        words = (words + delta).slice(-1600);
        setGuestCaption(speaker === "guest");
        setTranscript(words);
        if (speaker === "guest") {
          if (/[\p{L}\p{N}]/u.test(delta)) heard = true;
          if(room) music.input(delta);
          farewell.input(delta);
          // Update on clear fragments. Keep the question/history flush timer independent.
          if (words===delta || (startMs!==undefined && lastCaptionEnd>=0 && startMs-lastCaptionEnd>540) ||
              /[.。！？!?]\s*$/u.test(languageWords)) languageWords="";
          lastCaptionEnd=endMs ?? -Infinity;
          languageWords=(languageWords+delta).slice(-160);
          const reply = liveReplyLanguage(languageWords);
          if (reply && reportNuboKioskSpeech(languageWords, undefined, liveDisplayLanguage(reply)) && languageTime) {
            const elapsed=languageTime.detect(performance.now());
            const label={zh:"國語",nan:"台語",ja:"日語",en:"英語",ko:"韓語",vi:"越南語"}[reply];
            languageLabel=label+(elapsed===undefined ? " · " : " 判定約 "+elapsed+" 毫秒 · ");
            setTiming(languageLabel+"等待回應");
          }
          trackStaffTurn(words);
          handoff.guestTranscript(words);
        } else {
          if(room) music.reply();
          handoff.replyTranscript(delta);
          if (!player.paused) handoff.spoken();
        }
        clearTimeout(flushTimer);
        flushTimer = window.setTimeout(flush, speaker === "guest" ? 1200 : 1450);
      },
      async execute(name, args, id) {
        if (stopping) return { ok: false };
        const { room: current, musicEnabled } = getNuboGuestConfigSnapshot();
        if ((current?.roomNumber ?? null) !== room) return { ok: false, error: "room_changed" };
        const definition = webVoiceTools(current && { ...current, musicEnabled },isDesk).find(tool => tool.name === name);
        if (!definition || definition.parameters.required.some(key => args[key] == null) ||
            Object.keys(args).some(key => !Object.hasOwn(definition.parameters.properties, key))) {
          return { ok: false, error: "tool_unavailable" };
        }
        if (isDesk && name==="desk_lunar_calendar") {
          try {
            const result=await fetch("/api/desk-face/calendar",{method:"POST",cache:"no-store",redirect:"error",
              signal:AbortSignal.timeout(3500),headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1"},
              body:JSON.stringify(args)});
            if(result.ok&&!stopping)return await result.json();
          } catch { /* report unavailable, never infer a lunar date */ }
          return {ok:false,error:"農曆查詢未完成，勿猜測日期"};
        }
        if (name === "open_youtube" || name === "control_youtube") return music.execute(name, args);
        if (name === "end_voice_call") return { ok: await farewell.confirm(args.utterance) };
        if (name === "search_nearby") return showNearby(args.query, args.location);
        if (name === "get_guest_guide") {
          const finish = avatar.current?.beginLookup(name);
          try { return readGuestGuide(args.topic); } finally { finish?.(); }
        }
        if (name === "show_room_photos") {
          const floor = handoff.roomPhotoFloor(args.roomCode);
          setPhoto({ floor });
          return { ok: true, shown: true, floor };
        }
        if (name === "open_mobile_app" && args.app !== "maps") return { ok: false };
        if (name === "google_home_light") return executeRoomLight(!!current?.lightEnabled, args);
        if (name === "guest_service_alert" || name === "notify_arrival_intent") {
          if (name === "guest_service_alert" && room) args = { ...args, roomNumber: room };
          const receipt = staffTool(name, args);
          if (receipt) return receipt;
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
        const finish = avatar.current?.beginLookup(name);
        let result;
        try { result = await executeNuboBrowserTool({ id, name, args }); }
        finally { finish?.(); }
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
        if (faceCall || (isDesk && heard)) {
          deskGate.finishGreeting(performance.now(), heard);
          if (faceCall && connected && !heard) recordDeskQuiet();
        }
        flushLastQuestion();
        stopping = true;
        music.dispose();
        farewell.dispose();
        clearTimeout(flushTimer);
        avatar.current?.reset();
        if (manualDeskEnd.current) {
          manualDeskEnd.current = false;
          setDeskHangups(n => n + 1);
        }
        active.current = null;
        liveCall.current = null;
        handoff.reset();
        resetLink();
        setBlocked(false);
        setPhoto(null);
        setTranscript("");
        setGuestCaption(false);
        if (timingEnabled && !samples && !firstSound) setTiming("未測得可配對的語音");
        setError(message || "");
        mic.current = null;
        setBackup(Boolean(useBackup && !guard));
        setState(message ? "error" : "idle");
        notifyNuboVoicePhase(message ? "error" : "idle");
        if (room && message) reportRoomVoiceFailure(useBackup ? "rtc_failed" : "session_error");
      },
    });
    liveCall.current = stop;
    active.current = () => {
      flushLastQuestion();
      stopping = true;
      music.dispose();
      avatar.current?.reset();
      farewell.dispose();
      clearTimeout(flushTimer);
      handoff.reset();
      stop();
    };
  }

  return <div data-nubo-web-call="live" data-instant-response={paired ? "2.2" : undefined} style={{ display: "contents" }}>
    {deskFaceAutoWakeEnabled && room === null && <NuboDeskFaceWake lock22 enabled presence={deskPresence} gate={deskGate} gaze={gaze}
      onSuppressed={recordDeskSuppression} manualHangups={deskHangups} preferences={preferences}
      busy={state !== "idle" && state !== "error"} onLeave={replace => {
        const old=liveCall.current;
        active.current?.();
        if(replace)old?.finishDeskChange();
      }} mic={mic} nextMode={nextMode} nextVision={nextVision}
      onWake={faces => toggle(getNuboKioskLanguage().voiceLanguage, true, faces)} />}
    <NuboConciergeKiosk micBelowCall={isDesk && !!mic.current?.assist}
      holdVisible={isDesk && state==="connected" && !!mic.current?.assist && mic.current.speech.mode==="smart" && micStatus!=="suspended"}
      deskMic={state === "connected" && mic.current ? <NuboDeskMicControl camNote={camNote} showLamp input={mic.current} status={micStatus} /> : null}
      x1Live={room !== null ? {player:audio,feed:avatar} : undefined}
      deskAvatar={isDesk ? {player:audio,feed:avatar,preferences,gaze} : undefined} state={state} transcript={transcript} guestCaption={guestCaption} callError={error} canCancelDial
      onLanguageChange={choice => liveCall.current?.chooseLanguage(choice) ?? Promise.resolve(false)}
      onMusicHangup={() => active.current?.()}
      onRoomWake={room ? takeMic => toggle(getNuboKioskLanguage().voiceLanguage,true,[],true,takeMic) : undefined}
      onToggleCall={language => {
        if (isDesk && active.current && state === "connected") manualDeskEnd.current = true;
        toggle(language);
      }} roomPhotoRequest={photo} onPhotoBrowsingChange={browse}
      blockedBookingUrl={link.blocked ? link.url : undefined} onBookingClick={url => handoff.manual(url)}
      getRoomPhotoFloor={() => handoff.roomPhotoFloor()}>
    </NuboConciergeKiosk>
    <audio autoPlay hidden ref={audio} />
    {!mic.current?.assist && timing && <output data-nubo-timing style={{ ...actionStyle, pointerEvents: "none", padding: "6px 12px", fontSize: 14 }}>
      {timing}
    </output>}
    {blocked && <button type="button" style={actionStyle} onClick={() => {
      void audio.current?.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    }}>開啟通話聲音</button>}
    {backup && <button type="button" style={actionStyle} onClick={onBackup}>切換至原有聲線</button>}
  </div>;
}

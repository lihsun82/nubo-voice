"use client";
import {JJ1Call,enterSCI,type Notice} from "@/lib/jj1-client";
import {JJ1Offer} from "@/components/JJ1Offer";
import {orderMessage,type DeskOrderMode} from "@/lib/desk-order";
import {submitDeskOrder} from "@/lib/desk-order-client";
import { trackStaffTurn, staffTool } from "@/lib/nubo-staff-client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DeskGaze } from "@/lib/nubo-desk-gaze";
import { LockedVision } from "@/lib/desk-vision22";
import { VisionSpeech } from "@/lib/nubo-desk-vision";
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
import { getNuboKioskLanguage, reportNuboKioskSpeech, type NuboKioskLanguage } from "@/lib/nubo-kiosk-language";
import { deskAvatarDefaults } from "@/lib/nubo-desk-avatar";
import type { DeskAvatarFeed } from "@/lib/nubo-v5-timing";
import { NuboDeskFaceWake } from "@/components/NuboDeskFaceWake";
import { liveDisplayLanguage, liveReplyLanguage } from "@/lib/nubo-live-language";
import { createLiveFarewellGate } from "@/lib/nubo-live-farewell";
import { prepareInstantAudio, type InstantAudio } from "@/lib/nubo-instant-opening";
import { languageClock } from "@/lib/nubo-live-playback";
import { startLiveCall, warmTrialDesk } from "@/lib/nubo-live-connection";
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

type Props = { trial?:{sci?:boolean;orderMode?:DeskOrderMode;independent?:boolean;assist?:boolean;replyFix?:boolean;mask?:boolean;relay?:boolean;cam?:boolean;lock22?:boolean;audio?:InstantAudio;fast?:boolean;shortCue?:boolean}; room: string | null; onBackup: () => void; deskFaceAutoWakeEnabled?: boolean };
const actionStyle: React.CSSProperties = {
  position: "fixed", zIndex: 105, bottom: "max(28px,env(safe-area-inset-bottom))",
  left: "50%", transform: "translateX(-50%)", background: "#132b48", color: "#fff",
  padding: "14px 20px", border: "1px solid #a7f3e8", borderRadius: 16, width: "max-content",
};

export function NuboLiveVoiceConsole({ trial,room, onBackup, deskFaceAutoWakeEnabled = false }: Props) {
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
  const orderMode=isDesk?trial?.orderMode:undefined;
  const jj1=!!(isDesk && trial?.sci && orderMode==="practice");
  const currentJJ1=useRef<JJ1Call|null>(null);
  const [notice,showJJ1]=useState<Notice>({message:""});
  const [orderNote,setOrderNote]=useState("");
  const instant = useRef<InstantAudio | undefined>(undefined);
  const [audioCheck,setAudioCheck] = useState("");
  const paired = isDesk || room !== null;
  useEffect(() => {
    if (!paired) return;
    const audio = trial?.audio ?? prepareInstantAudio();
    instant.current = audio;
    return () => {
      instant.current = undefined;
      if (audio && !trial?.audio) void audio.ctx.close().catch(()=>{});
    };
  }, [paired,trial?.audio]);
  useEffect(() => {
    if (!isDesk || state!=="connected" || micStatus!=="suspended") return;
    const guard=mic.current;
    const recover=()=>{ if(guard && mic.current===guard && !document.hidden) guard.resume(); };
    const retry=window.setTimeout(recover,350);
    window.addEventListener("pointerdown",recover);
    window.addEventListener("focus",recover);
    return ()=>{
      window.clearTimeout(retry);
      window.removeEventListener("pointerdown",recover);
      window.removeEventListener("focus",recover);
    };
  },[isDesk,state,micStatus]);
  const prepared=useRef<ReturnType<typeof warmTrialDesk>|undefined>(undefined);
  useEffect(()=>{
    if(!trial?.fast || !isDesk || state!=="idle" || document.hidden || !trial.audio)return;
    const ctx=trial.audio.ctx;
    const timer=window.setTimeout(()=>{
      if(document.hidden || active.current)return;
      setTiming("正在準備快速直連");
      try{
        const {voiceLanguage,preference}=getNuboKioskLanguage();
        prepared.current=warmTrialDesk(ctx,voiceLanguage,setTiming,trial.shortCue,preference===voiceLanguage);
      }
      catch{setTiming("一般直連待命")}
    },80);
    return ()=>{clearTimeout(timer);const prev=prepared.current;prepared.current=undefined;prev?.close()};
  },[trial?.fast,trial?.shortCue,trial?.audio,isDesk,state]);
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

  function toggle(language: NuboKioskLanguage, autoWake = false, faces:DeskFace[] = [], roomWake = false, takeMic?:()=>MediaStream|undefined,arrivalAt?:number) {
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
    if(trial?.cam && !vision){setError("尚未取得 Vision 設定，請重啟測試。");return;}
    const speech = vision && trial?.lock22 ? new LockedVision(faces,vision.sensitivity) : vision ? new VisionSpeech(faces, {mode:"vision",sensitivity:vision.sensitivity,suppress:vision.suppress})
      : mode==="normal" ? null : new DeskSpeech(mode,faces);
    const guard = speech ? new DeskMicrophone(speech,setMicStatus,isDesk && !!vision) : null;
    if(trial?.cam && isDesk && guard && speech instanceof LockedVision){
      guard.independent=!!trial.independent;
      guard.assist=!!trial.assist;guard.replyFix=!!trial.replyFix;guard.relay=!!trial.relay;guard.mask=!!trial.mask;
      setCamNote("迎賓後載入");
      guard.camReport=note=>{if(mic.current===guard)setCamNote(note);};
    }
    mic.current = guard;
    setMicStatus("waiting");
    avatar.current?.reset();
    setBackup(false);
    setBlocked(false);
    setError("");
    setTranscript("");
    setGuestCaption(false);
    const timingEnabled = !!trial || new URLSearchParams(window.location.search).get("voiceTiming") === "1";
    setTiming(trial ? "AI 直連中" : timingEnabled ? "回應計時中" : "");
    const started = trial && arrivalAt!==undefined ? arrivalAt : performance.now();
    setAudioCheck("");
    let lastInput=-Infinity, lastGate=-Infinity, lastSend=-Infinity, lastOutput=-Infinity, lastUpdate=-Infinity;
    let inbound=-Infinity;
    if(timingEnabled && isDesk && guard) {
      guard.onMeter=(_,rms,open,status)=>{
        const now=performance.now();
        if(rms>=.006)lastInput=now;
        if(open)lastGate=now;
        if(now-lastUpdate<200)return;
        lastUpdate=now;
        const flag=(time:number)=>now-time<700?"有":"—";
        setAudioCheck(status==="suspended"?"收音暫停，請點一下螢幕":
          "麥克風"+flag(lastInput)+" · 放行"+flag(lastGate)+" · 送話音量"+flag(lastSend)+(trial?.replyFix?" · AI 音訊"+flag(inbound)+" · "+(player.paused?"播放器暫停":player.muted?"暫時靜音":player.volume===0?"音量為零":"播放中"):" · 回覆音量"+flag(lastOutput)));
      };
    }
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
    const bookingLink = jj1?Promise.resolve(null):loadGuestBookingLink();
    const sci=jj1 ? new JJ1Call(showJJ1,flow=>{
      if(stopping||document.hidden)return;
      enterSCI(flow);
      active.current?.();
    }):null;
    currentJJ1.current=sci;
    const recentAlerts = new Map<string, number>();
    let orderRequest:AbortController|undefined;
    function cancelOrder(){
      orderRequest?.abort();
      orderRequest=undefined;
      if(orderMode)setOrderNote("");
    }

    function flush() {
      clearTimeout(flushTimer);
      if (stopping) return;
      if (lastSpeaker === "guest" && words.trim()) {
        if(sci)void sci.finish(words.trim());
        if(!orderMode){handoff.finishGuestSpeech();recordNuboQuestion(words.trim());}
      } else if (lastSpeaker === "assistant") {
        handoff.endReply();
        if (!playing) handoff.playback(false);
      }
      lastSpeaker = "";
      words = "";
    }

    const flushLastQuestion = () => {
      if(!orderMode && lastSpeaker==="guest" && words.trim()) recordNuboQuestion(words);
      lastSpeaker=""; words="";
    };
    if(guard?.relay)guard.onTransfer=()=>{
      sci?.reset();
      cancelOrder();
      clearTimeout(flushTimer);flushLastQuestion();handoff.reset();resetLink();
      setTranscript("");setPhoto(null);languageWords="";languageTime?.reset();
    };
    const pilot = room==="201" && getNuboGuestConfigSnapshot().room?.roomNumber===room &&
      getNuboGuestConfigSnapshot().roomWakeEnabled && getNuboGuestConfigSnapshot().wake201;
    const warm=prepared.current;
    prepared.current=undefined;
    const stop = startLiveCall({
      warm,
      trial:!!trial,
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
          isDesk ? (faceCall ? "face" : "button") : room ? (roomWake ? "voice" : "button") : undefined);
        setState("connected");
        syncNuboLivePlaybackPhase(false);
      },
      playback(active) {
        if (stopping) return;
        playing = active;
        if(active && trial?.cam)guard?.beginCam();
        syncNuboLivePlaybackPhase(active);
        // The existing booking handoff still needs the end of the transcript
        // AND the end of audible playback. A pause alone must not open a page.
        if (active) {
          languageTime?.reset();
          handoff.playback(true);
          handoff.spoken();
        } else if (lastSpeaker !== "assistant") handoff.playback(false);
      },
      inputLevel:timingEnabled && isDesk ? (level,now)=>{
        languageTime?.sample(level,now);
        if(level!==undefined && level>=.006) lastSend=now;
      } : languageTime?.sample,
      timing: timingEnabled ? ms => {
        if (stopping) return;
        const value = ms === "overlap" ? "可能重疊" : "約 " + (ms / 1000).toFixed(1) + " 秒";
        setTiming(languageLabel + "第 " + (++samples) + " 次回應 · " + value);
        languageLabel="";
      } : undefined,
      blocked() { setBlocked(true); },
      restored(){if(!stopping)setBlocked(false);},
      remoteLevel: isDesk || room !== null ? (level, playable) => {
        if(trial?.replyFix && (level??0)>.005)inbound=performance.now();
        if(timingEnabled && playable && level!==undefined && level>=.006) {
          lastOutput=performance.now();
          if(trial?.cam)guard?.beginCam();
          if(trial && !stopping && !firstSound) {
            firstSound=Math.round(lastOutput-started);
            if(!samples)setTiming("收到 AI 語音 · " + firstSound + " 毫秒");
          }
        }
        avatar.current?.level(level,playable);
      } : undefined,
      caption(speaker, delta, startMs, endMs) {
        if (stopping) return;
        if (speaker === "assistant") avatar.current?.segment(delta,startMs,endMs);
        else avatar.current?.guest();
        if (speaker !== lastSpeaker || Date.now() - lastDelta > 1600) {
          if (lastSpeaker === "assistant" && speaker === "guest") handoff.interrupt();
          flush();
          if (speaker === "guest") {cancelOrder();handoff.guestTurn();sci?.begin();}
          else handoff.playback(true);
        }
        lastDelta = Date.now();
        lastSpeaker = speaker;
        words = (words + delta).slice(-1600);
        setGuestCaption(speaker === "guest");
        setTranscript(orderMode && speaker==="guest" ? "正在聆聽…" :
          orderMode ? words.replace(/努波/g,"NUBO").replace(/[0-9０-９]{3,}/g,"•••") :
          trial && speaker==="assistant" ? words.replace(/努波/g,"NUBO") : words);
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
          if(!orderMode){trackStaffTurn(words);handoff.guestTranscript(words);}
        } else {
          if(room) music.reply();
          sci?.reply(delta);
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
        if(sci&&name!=="end_voice_call"){
          if(name!=="desk_lookup_source_order"&&name!=="jj1_quote")return {ok:false,error:"test_only"};
          const done=avatar.current?.beginLookup("pms_lookup_reservation");
          try{return await sci.tool(name,args)}finally{done?.()}
        }
        if(orderMode && name==="desk_lookup_source_order"){
          cancelOrder();handoff.invalidate();resetLink();
          const controller=orderRequest=new AbortController();
          const finish=avatar.current?.beginLookup("pms_lookup_reservation");
          setOrderNote(orderMode==="practice"?"演練核對中":"正在連線查詢");
          try{
            const answer=await submitDeskOrder(args,orderMode,controller.signal);
            if(stopping||controller.signal.aborted||orderRequest!==controller){
              return {superseded:true,instruction:"Discard the old result and answer only the current guest."};
            }
            const speechText=orderMessage(answer);
            setOrderNote(answer.via==="pms" && answer.asOf
              ? "PMS 回覆 · "+new Date(answer.asOf).toLocaleTimeString("zh-TW",{timeZone:"Asia/Taipei",hour12:false})+
                (answer.outcome==="verified"?" · 已核對":" · 請人工核對")
              : answer.outcome==="verified"?"演練核對成功":answer.outcome==="review"?"演練無法核對":"無法完成核對");
            return {via:answer.via,outcome:answer.outcome,speechText};
          }finally{
            if(orderRequest===controller)orderRequest=undefined;
            finish?.();
          }
        }
        if(orderMode && ["pms_lookup_reservation","guide_guest_booking","research_now","search_nearby","open_mobile_app","travel_plan","get_weather"].includes(name))return {ok:false,error:"trial_read_only"};
        const definition = webVoiceTools(current && { ...current, musicEnabled },isDesk).find(tool => tool.name === name);
        if (!definition || definition.parameters.required.some(key => args[key] == null) ||
            Object.keys(args).some(key => !Object.hasOwn(definition.parameters.properties, key))) {
          return { ok: false, error: "tool_unavailable" };
        }
        if(trial && ["guest_service_alert","notify_arrival_intent"].includes(name))return {ok:false,error:"實測不發送通知"};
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
        flushLastQuestion();cancelOrder();sci?.reset();if(currentJJ1.current===sci)currentJJ1.current=null;
        stopping = true;
        setAudioCheck("");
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
      flushLastQuestion();cancelOrder();sci?.reset();if(currentJJ1.current===sci)currentJJ1.current=null;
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
    {deskFaceAutoWakeEnabled && room === null && <NuboDeskFaceWake lock22={trial?.lock22} enabled presence={deskPresence} gate={deskGate} gaze={gaze}
      onSuppressed={recordDeskSuppression} manualHangups={deskHangups} preferences={preferences}
      busy={state !== "idle" && state !== "error"} onLeave={replace => {
        const old=liveCall.current;
        active.current?.();
        if(replace)old?.finishDeskChange();
      }} mic={mic} nextMode={nextMode} nextVision={nextVision}
      onWake={(faces,at) => toggle(getNuboKioskLanguage().voiceLanguage, true, faces,false,undefined,at)} />}
    <NuboConciergeKiosk micBelowCall={!!trial?.assist && isDesk} deskMic={state === "connected" && mic.current ? <NuboDeskMicControl camNote={trial?.cam?camNote:undefined} showLamp input={mic.current} status={micStatus} /> : null}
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
    {jj1&&<JJ1Offer notice={notice} confirm={()=>void currentJJ1.current?.confirm()} cancel={()=>currentJJ1.current?.reset()} />}
    {orderMode&&!jj1&&<output role="status" style={{position:"fixed",zIndex:112,bottom:"max(6px,env(safe-area-inset-bottom))",left:"50%",transform:"translateX(-50%)",fontSize:13,lineHeight:1.35,padding:"4px 10px",pointerEvents:"none",whiteSpace:"nowrap",borderRadius:12,background:"#091a30ed",color:orderMode==="practice"?"#ffda96":"#9feecf"}}>
      {orderMode==="practice"?"T2 · 虛構訂單演練":"T2 · 來源單號即時查詢"}{orderNote?"　"+orderNote:""}
    </output>}
    <audio autoPlay hidden ref={audio} />
    {!trial?.assist && timing && <output data-nubo-timing style={{ ...actionStyle, pointerEvents: "none", maxWidth:"96vw", padding: "6px 12px", fontSize: 14 }}>
      {timing}{audioCheck && <><br />{audioCheck}</>}
    </output>}
    {blocked && <button type="button" style={actionStyle} onClick={() => {
      void audio.current?.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    }}>開啟通話聲音</button>}
    {backup && <button type="button" style={actionStyle} onClick={onBackup}>{trial?"重新啟動測試":"切換至原有聲線"}</button>}
  </div>;
}

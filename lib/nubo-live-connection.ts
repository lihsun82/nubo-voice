import {replyRecovery} from "./desk-reply-recovery";
import {prepareTrialDesk} from "./desk-trial-warm";
import {NUBO_SELECTED_GREETINGS,NUBO_KIOSK_GREETINGS} from "./nubo-greetings";
export function warmTrialDesk(ctx:AudioContext,language:NuboKioskLanguage,status:(s:string)=>void,shortCue=false,selected=false){
  return prepareTrialDesk(ctx,language,gatherIce,status,shortCue,selected);
}
import { deskFloor, deskIntent, type DeskSignal } from "./nubo-desk-turn";
import { createPublicCheck } from "./nubo-live-public-check";
import { monitorLivePlayback, type VoiceGap } from "./nubo-live-playback";
import { openInstantAudio, type InstantAudio, type OpeningMode } from "./nubo-instant-opening";
import { playLiveDial } from "./nubo-call-tones";
import type { NuboKioskLanguage, LanguagePreference } from "./nubo-kiosk-language";
import { roomHasMusic } from "./nubo-room-youtube";
import { getNuboGuestConfigSnapshot } from "./nubo-guest-features";

function gatherIce(peer: RTCPeerConnection, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(false), 10_000);
    const changed = () => { if (peer.iceGatheringState === "complete") finish(true); };
    const cancel = () => finish(false);
    function finish(ok: boolean) {
      clearTimeout(timeout);
      peer.removeEventListener("icegatheringstatechange", changed);
      signal.removeEventListener("abort", cancel);
      if (ok) resolve();
      else reject(new Error("ICE unavailable"));
    }
    peer.addEventListener("icegatheringstatechange", changed);
    signal.addEventListener("abort", cancel);
    if (signal.aborted) cancel();
    else changed();
  });
}


import type { DeskMicrophone } from "./nubo-desk-microphone";
import type { DeskCallPresence } from "./nubo-face-wake-gate";
type LiveCall = {
  trial?:boolean;
  warm?:ReturnType<typeof warmTrialDesk>;
  deskPresence?: DeskCallPresence;
  deskMic?: DeskMicrophone;
  deskVision?: boolean;
  deskInterrupt?: () => void;
  deskState?: (state:"listening"|"pause"|"ready"|"waiting")=>void;
  player: HTMLAudioElement;
  room: string | null;
  language: NuboKioskLanguage;
  selectedLanguage: boolean;
  autoWake?: boolean;
  instant?: InstantAudio;
  wakeMic?: MediaStream;
  openingText?: (text:string)=>void;
  openingLevel?: (level:number)=>void;
  connecting: () => void;
  connected: () => void;
  finished: (error?: string, offerBackup?: boolean) => void;
  playback: (active: boolean) => void;
  remoteLevel?: (value: number | undefined, playable: boolean) => void;
  timing?: (ms: VoiceGap) => void;
  inputLevel?: (value:number|undefined,now:number)=>void;
  caption: (speaker: "guest" | "assistant", delta: string, startMs?: number, endMs?: number) => void;
  execute: (name: string, args: Record<string, unknown>, id: string) => Promise<unknown>;
  browsing: () => boolean;
  blocked: () => void;
  restored?:()=>void;
};

export function startLiveCall(call: LiveCall) {
  const { player, room, language } = call;
  const abort = new AbortController();
  let languageHandle: string | null = null;
  // Prepare the offer after the first ring. Keep media disconnected until
  // both rings finish so the guest hears the entire greeting exactly once.
  let firstRingDone!: () => void;
  const firstRing = new Promise<void>(resolve => { firstRingDone = resolve; });
  const dial = call.autoWake
    ? Promise.resolve().then(() => { firstRingDone(); if (!abort.signal.aborted) call.connecting(); })
    : playLiveDial(abort.signal, firstRingDone)
      .catch(() => { /* A blocked or missing sound must not block a call. */ })
      .then(() => { if (!abort.signal.aborted) call.connecting(); });
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let microphone: MediaStream | undefined = call.wakeMic;
  let opening: Awaited<ReturnType<typeof openInstantAudio>>;
  let openingMode: OpeningMode = "cloud";
  const deskWelcome = room === null && (!!call.autoWake || !!call.deskPresence);
  const trial = deskWelcome && !!call.trial;

  let pendingWarm=call.warm;
  if(!trial || !call.autoWake || pendingWarm?.language!==language || (pendingWarm.shortCue && pendingWarm.selected!==!!call.selectedLanguage)){
    pendingWarm?.close();pendingWarm=undefined;
  }
  let remote: MediaStream | undefined;
  let checkReply:(()=>void)|undefined;
  let cancelDeskPlayback: (()=>void)|undefined;
  function playRemote() {
    if (!remote || ended || closing || player.srcObject === remote) return;
    const stream = remote;
    player.srcObject = stream;
    if (deskWelcome) {
      cancelDeskPlayback?.();
      let disposed=false;
      const current=()=>!disposed && !ended && !closing && player.srcObject===stream;
      let retry=0, pending=false, blocked=false;
      const start=()=>{
        if(!current() || pending || blocked)return;
        pending=true;
        void player.play().then(()=>{ pending=false; },error=>{
          pending=false;
          if(!current() || !player.paused)return;
          if(error?.name==="NotAllowedError" || retry){ blocked=true; call.blocked(); }
          else retry=window.setTimeout(start,180);
        });
      };
      const check=()=>{if(current() && player.paused && !retry)start()};
      const track=stream.getAudioTracks()[0];
      track?.addEventListener("unmute",check,{once:true});
      // If the OS pauses the player during the initial route change,
      // retry only once. Do not override later pauses or hangups.
      let recovered=false;
      const recover=()=>{
        if(!current() || recovered || blocked || !player.paused || document.hidden)return;
        recovered=true;
        check();
      };
      const repair=call.deskMic?.replyFix ? replyRecovery(player,
        ()=>current() && !pending && !document.hidden && !floor?.quiet() && !player.muted &&
          !!track && track.readyState==="live",call.blocked,()=>{
            blocked=false;call.restored?.();
          }) : undefined;
      checkReply=repair?.check;
      const detach=()=>player.removeEventListener?.("pause",recover);
      if(repair){
        player.addEventListener("pause",repair.check);
        document.addEventListener("visibilitychange",repair.check);
      }
      if(trial && !repair)player.addEventListener?.("pause",recover);
      const cutoff=trial ? window.setTimeout(detach,5000) : undefined;
      cancelDeskPlayback=()=>{
        clearTimeout(cutoff);
        if(repair){
          repair.close();checkReply=undefined;
          player.removeEventListener("pause",repair.check);
          document.removeEventListener("visibilitychange",repair.check);
        }
        if(trial)detach();
        disposed=true;clearTimeout(retry);
        track?.removeEventListener("unmute",check);
      };
      start();
      return;
    }
    void player.play().catch(() => {
      if (!ended && !closing && player.srcObject === stream) call.blocked();
    });
  }
  let meter: ReturnType<typeof monitorLivePlayback> | undefined;
  let ready = false;
  let ended = false;
  let closing = false;
  let timer: number | undefined;
  let disconnect: number | undefined;
  let idle: number | undefined;
  let heardGuest = false;
  let lastActivity = Date.now();
  let inFlight = 0;
  const completed = new Set<string>();
  const captionIds = new Set<string>();
  const connectionError = "語音連線中斷，請重新撥打。";

  let order=0;
  let turnRevision=0;
  let screenHold=false;
  let guestWords="";
  function cue(mode:DeskSignal) {
    if(!ready || ended || closing) return;
    lastActivity=Date.now();
    const seq=++order;
    if (languageHandle) {
      // Keep privileged instructions on the trusted connection. The UI
      // supplies a bounded enum, never a prompt or guest transcript.
      const transmit=async (retry:boolean):Promise<void>=>{
        if (ended || closing || seq!==order) return;
        try {
          const status=await fetch("/api/web-voice",{
            method:"PATCH",cache:"no-store",redirect:"error",
            headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1",...(trial?{"X-Nubo-Desk-Trial":typeof location!=="undefined"&&location.pathname==="/jj1"?"sci3":"1"}:{})},
            body:JSON.stringify({handle:languageHandle,floor:mode,seq}),
            signal:AbortSignal.any([abort.signal,AbortSignal.timeout(3000)]),
          });
          if (status.ok || status.status!==409) return;
        } catch { /* A missed cue cannot be allowed to disconnect the guest. */ }
        if(retry && seq===order && !ended && !closing) {
          window.setTimeout(()=>void transmit(false),180);
        }
      };
      void transmit(true);
    }
  }
  const floor=room===null && call.deskMic ? deskFloor({
    player,signal:cue,state:call.deskState,vision:call.deskVision,
    interrupt(){
      opening?.interrupt();
      call.remoteLevel?.(0,false);
      call.deskInterrupt?.();
      screenHold=true;
      guestWords="";
      checks.output();
    }
  }) : undefined;
  if(call.deskMic && floor) call.deskMic.floor=floor;
  let factSequence = 0;
  const checks = createPublicCheck(async question => {
    if (!ready || ended || closing) return;
    inFlight++;
    try { return await call.execute("research_now", {question}, "public_check_"+ ++factSequence); }
    finally { inFlight--; lastActivity=Date.now(); }
  }, content => {
    if (!floor?.quiet() && ready && !ended && !closing) send({type:"session.commentary.append", delegation_id:null,
      event_id:"fact_result_"+ ++factSequence, content});
  });

  function silence() {
    pendingWarm?.close();
    cancelDeskPlayback?.();
    checks.close();
    if(floor) player.pause();
    floor?.close();
    opening?.stop();
    meter?.stop();
    meter = undefined;
    call.deskMic?.stop();
    microphone?.getTracks().forEach(track => track.stop());
    if(!floor) player.pause();
    player.srcObject = null;
  }

  function finish(error?: string, offerBackup = false) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearTimeout(disconnect);
    clearInterval(idle);
    abort.abort();
    silence();
    channel?.close();
    peer?.close();
    call.finished(error, offerBackup);
  }

  function send(event: object) {
    if (channel?.readyState !== "open" || ended) return false;
    try {
      channel.send(JSON.stringify(event));
      return true;
    } catch { return false; }
  }

  function stop() {
    if (ended || closing) return;
    if (!ready || channel?.readyState !== "open") return finish();
    closing = true;
    silence();
    clearTimeout(timer);
    timer = window.setTimeout(() => finish(), 3500);
    if (!send({ type: "session.close" })) finish();
  }

  // Only final function items carry complete arguments. The server disables
  // parallel tool calls. Duplicate/late data must never dispatch a second task.
  async function dispatch(item: { name: string; call_id: string; arguments: string }) {
    const id = item.call_id;
    if (!id || typeof id !== "string" || completed.has(id) || !ready || ended || closing) return;
    completed.add(id);
    const revision=turnRevision;
    inFlight++;
    let output = '{"ok":false,"error":"tool_unavailable"}';
    try {
      const args = JSON.parse(item.arguments);
      if (args && typeof args === "object" && !Array.isArray(args)) {
        const search=item.name==="research_now" && typeof args.question==="string" && Object.keys(args).length===1;
        if (!search && item.name!=="get_current_time") checks.cancel();
        const result = search
          ? await checks.request(args.question, question=>call.execute(item.name,{question},id))
          : await call.execute(item.name, args, id);
        if (result !== undefined) output = JSON.stringify(result);
      }
    } catch { /* Keep private tool errors out of the call. */ }
    finally { inFlight--; lastActivity = Date.now(); }
    if (ended || closing) return;
    if (floor && revision!==turnRevision && /^(research_now|search_nearby|get_weather|get_guest_guide|get_current_time|desk_lunar_calendar|travel_plan|desk_lookup_source_order)$/.test(item.name)) {
      output=JSON.stringify({superseded:true,instruction:"Ignore this outdated lookup. Only follow the guest’s latest question."});
    }
    const accepted = send({ type: "response.item.create", item: { type: "function_call_output", call_id: id, output } });
    if (!accepted || !send({ type: "response.create" })) finish(connectionError, true);
  }

  // Use the existing hotel idle setting, not a fixed maximum call length.
  // Deltas track conversation activity. Check the actual media as well before
  // ending a quiet session, so delayed captions do not cut off either speaker.
  function checkIdle() {
    const configured = getNuboGuestConfigSnapshot().idleSeconds * 1000;
    const limit = call.autoWake && !heardGuest ? Math.min(15_000, configured) : configured;
    if (ended || closing || !ready || !peer) return;
    if (call.browsing() || inFlight > 0) { lastActivity = Date.now(); return; }
    // Re-check after asynchronous stats, including rejection. A guest may
    // have left or returned while the browser was sampling audio.
    const idleDue = () => !ended && !closing && !inFlight &&
      Date.now() - lastActivity >= limit &&
      !(room === null && call.deskPresence?.defersIdle(performance.now(), limit));
    if (!idleDue()) return;
    void peer.getStats().then(stats => {
      let active = false;
      stats.forEach(report => {
        if (report.kind === "audio" && report.audioLevel > 0.035) active = true;
      });
      if (active) lastActivity = Date.now();
      if (idleDue() && !call.browsing()) stop();
    }).catch(() => { if (idleDue()) stop(); });
  }

  async function connect() {
    if (ended) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      return finish("請更新瀏覽器或 X1 的 Android System WebView 後重試。", true);
    }
    const prepare = (source?:MediaStream)=>call.instant ? openInstantAudio(call.instant,source,{
        signal:abort.signal, language, roomCall: room!==null,
        liveWelcome:deskWelcome, selectedLanguage:call.selectedLanguage,
        autoWake:!!call.autoWake, level:value=>call.openingLevel?.(value),
        caption:text=>call.openingText?.(text), failure:message=>finish(message,true),
    }) : undefined;
    // The trial uses one remote track from greeting through the final reply.
    // Local graph energy cannot confirm that a phone speaker played the clip.
    const stream = microphone?.active ? microphone : await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }, video: false,
    });
    if (ended) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    microphone = stream;
    let outgoing = stream;
    if (call.deskMic) {
      try { outgoing = call.deskMic.attach(stream); }
      catch { return finish("智慧收音無法啟動，請聯絡櫃檯人員。"); }
    }
    timer = window.setTimeout(() => finish("語音連線逾時，請再試一次。", true), 30_000);
    // Never give the opening buffer a second path around the desk speech gate.
    if(call.instant) {
      opening = await prepare(outgoing);
      if(ended) { opening?.stop(); return; }
      if(opening){
        outgoing=opening.stream;
      }
    }
    const hot=pendingWarm ? await pendingWarm.claim(outgoing.getAudioTracks()[0],abort.signal) : undefined;
    pendingWarm=undefined;
    if(ended || closing){hot?.pc.close();return}
    const pc = hot?.pc ?? new RTCPeerConnection();
    peer = pc;
    pc.ontrack = event => {
      if (ended || closing) return;
      remote = new MediaStream([event.track]);
      playRemote();
    };
    pc.onconnectionstatechange = () => {
      if (ended || closing) return;
      clearTimeout(disconnect);
      if (pc.connectionState === "disconnected") {
        disconnect = window.setTimeout(() => finish(connectionError, true), 7000);
      } else if (["failed", "closed"].includes(pc.connectionState)) finish(connectionError, true);
    };
    for (const track of stream.getAudioTracks()) {
      track.onended = () => finish("麥克風已中斷。");
    }
    if(!hot)for (const track of outgoing.getAudioTracks()) pc.addTrack(track, outgoing);
    channel = hot?.channel ?? pc.createDataChannel("oai-events");
    channel.onclose = () => closing ? finish() : finish(connectionError, true);
    channel.onerror = () => finish(connectionError, true);
    let heardMedia=false;
    const connected=()=>{
        ready = true;
        lastActivity = Date.now();
        clearTimeout(timer);
        idle = window.setInterval(checkIdle, 2000);
        opening?.accepted();
        call.connected();
        meter = monitorLivePlayback(pc, player, call.playback, call.timing, (level, playable) => {
          if(level!==undefined && level>.005)heardMedia=true;
          floor?.remote(level);
          if((level??0)>.004)checkReply?.();
          call.remoteLevel?.(level, playable);
        },call.inputLevel);
    };
    channel.onmessage = ({ data }) => {
      if (ended) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event?.type === "session.closed") return finish();
      if (closing) return;
      if (event?.type === "session.started" && !ready) {
        connected();
      } else if (event?.type === "error" || event?.type === "session.error") {
        // Optional silent context must never tear down a healthy primary call.
        if (event.type === "error" && typeof event.error?.client_event_id === "string" &&
            /^(language_cue_|fact_result_|desk_floor_)/.test(event.error.client_event_id)) return;
        finish("語音服務暫時無法使用。", true);
      } else if (ready && (event?.type === "session.input_transcript.delta" ||
                   event?.type === "session.output_transcript.delta") && typeof event.delta === "string" && event.delta) {
        if (typeof event.event_id === "string" && event.event_id) {
          if (captionIds.has(event.event_id)) return;
          captionIds.add(event.event_id);
          if (captionIds.size > 256) captionIds.delete(captionIds.values().next().value!);
        }
        if (event.type === "session.input_transcript.delta" && floor && !floor.input(event.delta)) return;
        lastActivity = Date.now();
        if (event.delta.trim()) opening?.interrupt();
        if (event.type === "session.input_transcript.delta" && event.delta.trim()) {
          heardGuest=true;
          if (floor && screenHold) {
            guestWords=(guestWords+event.delta).slice(-200);
            if (deskIntent(guestWords)!=="resume") {
              screenHold=false;
              turnRevision++;
            }
          }
        }
        if (event.type === "session.output_transcript.delta") {
          if (floor?.quiet()) return;
          screenHold=false;
          if(event.delta.trim()) floor?.output();
          checkReply?.();
          meter?.caption();
          if (event.delta.trim()) checks.output();
        } else checks.input(event.delta, event.start_ms, event.end_ms);
        call.caption(event.type === "session.input_transcript.delta" ? "guest" : "assistant", event.delta, event.start_ms, event.end_ms);
      } else if (ready && event?.type === "response.event") {
        lastActivity = Date.now();
        const inner = event.event;
        if (inner?.type === "response.output_item.done" && inner.item?.type === "function_call") {
          void dispatch(inner.item);
        } else if (inner?.type === "response.failed") {
          finish("目前無法完成查詢，請聯絡櫃檯。", true);
        }
      }
    };
    if(hot){
      languageHandle=hot.handle;
      remote=hot.remote;
      playRemote();
      connected();
      if(ended||closing)return;
      const line=(call.selectedLanguage?NUBO_SELECTED_GREETINGS:NUBO_KIOSK_GREETINGS)[language]
        .replace(/\bNUBO\b/g,language==="zh"||language==="nan"?"努波":"Nu-bo");
      // D already supplied the entire script at session creation. Send just the first word.
      const cue=({zh:call.selectedLanguage?"您好":"Hello",nan:"恁好",ja:call.selectedLanguage?"こんにちは":"Hello",en:"Hello",vi:"Xin chào",ko:"안녕하세요"})[language];
      const greet=()=>send({type:"session.commentary.append",delegation_id:null,content:hot.shortCue?cue:line});
      if(!greet())return finish(connectionError,true);
      // A delayed first answer must never queue another greeting.
      if(hot.shortCue)return;
      // No second channel or clip. Retry only when neither party has spoken.
      const check=window.setTimeout(()=>{
        if(ended||closing||heardGuest||heardMedia||captionIds.size||player.paused)return;
        greet();
      },3200);
      abort.signal.addEventListener("abort",()=>clearTimeout(check),{once:true});
      return;
    }
    // Paired desk calls must not suppress the live greeting based on a scheduled
    // local clip or a short microphone burst. Keep the buffered input intact.
    const selection=deskWelcome ? undefined : opening?.select();
    await pc.setLocalDescription(await pc.createOffer());
    // An unavailable ringtone must never block the call.
    const [, , selected]=await Promise.all([gatherIce(pc, abort.signal), Promise.race([firstRing, dial]), selection]);
    // No playback or 160 ms audio check on the critical path for face wake.
    openingMode=selected ?? "cloud";
    if (ended || closing) return;
    if(opening && !call.autoWake) void dial.then(()=>opening?.afterRings(openingMode));
    const response = await fetch("/api/web-voice", {
      method: "POST", cache: "no-store", redirect: "error", signal: abort.signal,
      headers: { "Content-Type": "application/json", "X-Nubo-Web-App": "1", ...(trial?{"X-Nubo-Desk-Trial":typeof location!=="undefined"&&location.pathname==="/jj1"?"sci3":"1"}:{}),
        ...(call.selectedLanguage ? {"X-Nubo-Selected-Language":language} : {}),
        ...(openingMode!=="cloud" ? {"X-Nubo-Opening":openingMode} : {}),
        ...(deskWelcome ? {"X-Nubo-Desk-Speaker":"live-v2"} : {}),
        ...(room ? { "X-Nubo-Voice-Room": room } : {}) },
      body: JSON.stringify({ sdp: pc.localDescription?.sdp, language, ...(roomHasMusic(room) ? {hasRoomTrack:true} : {}) }),
    });
    if (!response.ok) {
      if ([401, 403].includes(response.status)) return finish("請重新登入或確認客房配對。");
      if (trial && response.status===429) return finish("本次測試開啟次數過多，請稍後再試。");
      if (response.status === 409) return finish("語音設定已變更，請重新整理。", true);
      return finish("語音服務暫時無法連線。", true);
    }
    languageHandle = response.headers.get("X-Nubo-Call-Language");
    const [sdp] = await Promise.all([response.text(), dial]);
    if (!ended) await pc.setRemoteDescription({ type: "answer", sdp });
  }

  void Promise.resolve().then(connect).catch(error => {
    if (ended) return;
    if (error?.name === "NotAllowedError") finish("NuboNative" in window
      ? "請在 Android 設定中允許 X1 使用麥克風後重試。"
      : "請在瀏覽器允許使用麥克風後重試。");
    else if (!microphone) finish("無法啟用麥克風，請確認裝置可用。");
    else finish(connectionError, true);
  });
  async function chooseLanguage(choice: LanguagePreference) {
    if (!ready || ended || closing || !languageHandle || !meter) return false;
    if (!await meter.waitForQuiet() || ended || closing) return false;
    const response = await fetch("/api/web-voice", {
      method: "PATCH", cache: "no-store", redirect: "error",
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(4000)]),
      headers: { "Content-Type": "application/json", "X-Nubo-Web-App": "1", ...(trial?{"X-Nubo-Desk-Trial":typeof location!=="undefined"&&location.pathname==="/jj1"?"sci3":"1"}:{}),
        ...(room ? { "X-Nubo-Voice-Room": room } : {}) },
      body: JSON.stringify({ handle: languageHandle, language: choice }),
    });
    return response.ok && !ended && !closing;
  }
  return Object.assign(stop, { chooseLanguage, finishDeskChange:()=>{ if(call.deskPresence && closing)finish(); } });
}

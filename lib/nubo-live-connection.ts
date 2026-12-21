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
import { nextAction, type CounterGuide, type GuideView } from "./jinxin-counter";
import type { DeskLaunch } from "./nubo-desk-launch";
type LiveCall = {
  launchTrial?: DeskLaunch;
  counter?: CounterGuide;
  deskPresence?: DeskCallPresence;
  deskMic?: DeskMicrophone;
  deskInterrupt?: () => void;
  deskState?: (state:"listening"|"pause"|"ready"|"waiting")=>void;
  // Independent sandbox only; no paired session or hotel tools.
  deskTrial?: string;
  guideTrial?: string;
  inventoryTrial?: string;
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
};

export function startLiveCall(call: LiveCall) {
  const { player, room, language } = call;
  const counter = room === null ? call.counter : undefined;
  const guiding = () => counter?.active() === true;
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
  const deskWelcome = room === null && !!call.autoWake;
  const launch=deskWelcome && call.deskTrial && call.deskMic && !counter ? call.launchTrial : undefined;
  let local=launch?.take();
  if(local)peer=local.pc;
  let remote: MediaStream | undefined;
  function playRemote() {
    if (!remote || ended || closing || player.srcObject === remote) return;
    const stream = remote;
    player.srcObject = stream;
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
  const guideTrial = counter && !call.deskMic ? call.guideTrial : undefined;
  const inventoryTrial = room===null && !call.deskMic && !counter ? call.inventoryTrial : undefined;
  const trial = inventoryTrial || guideTrial || (room===null && !!call.deskMic ? call.deskTrial : undefined);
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
          const status=await fetch(launch ? "/desk-start/session" : trial ? "/desk-talk/session" : "/api/web-voice",{
            method:"PATCH",cache:"no-store",redirect:"error",
            headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1",...(trial?{"X-Nubo-Desk-Trial":trial}:{})},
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
    player,signal:cue,state:call.deskState,
    interrupt(){
      opening?.interrupt();
      call.remoteLevel?.(0,false);
      call.deskInterrupt?.();
      screenHold=true;
      guestWords="";
      checks.output();
    }
  }) : undefined;
  if(call.deskMic && floor) {
    call.deskMic.floor=floor;
    // Looking down at the scanner must not silence a guest.
    call.deskMic.counterActive=guiding;
  }
  const releaseFloor = counter?.subscribe(() => {
    if (guiding()) floor?.close();
  });
  if (guiding()) floor?.close();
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
    releaseFloor?.();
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
    if (floor && revision!==turnRevision && /^(research_now|search_nearby|get_weather|get_guest_guide|get_current_time|travel_plan)$/.test(item.name)) {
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
    const limit = inventoryTrial ? 180_000 : call.autoWake && !heardGuest ? Math.min(15_000, configured) : configured;
    if (ended || closing || !ready || !peer) return;
    if (guiding()) return;
    if (call.browsing() || inFlight > 0) { lastActivity = Date.now(); return; }
    // Re-check after asynchronous stats, including rejection. A guest may
    // have left or returned while the browser was sampling audio.
    const idleDue = () => !ended && !closing && !inFlight && !guiding() &&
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
      opening = await openInstantAudio(call.instant,outgoing,{
        signal:abort.signal, language, roomCall: room!==null,
        liveWelcome:deskWelcome, selectedLanguage:call.selectedLanguage,
        autoWake:!!call.autoWake, level:value=>call.openingLevel?.(value),
        caption:text=>call.openingText?.(text), failure:message=>finish(message,true),
      });
      if(ended) { opening?.stop(); return; }
      if(opening) outgoing=opening.stream;
    }
    // Only the gated track is attached. A speculative peer was never sent
    // to a service and can always be dropped before the first POST.
    if(local){
      try{
        const track=outgoing.getAudioTracks()[0];
        if(!track || track.readyState!=="live")throw Error("audio unavailable");
        await local.sender.replaceTrack(track);
      }catch{local.pc.close();local=undefined;}
      if(ended || closing)return;
    }
    const pc = local?.pc ?? new RTCPeerConnection();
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
    if(!local)for (const track of outgoing.getAudioTracks()) pc.addTrack(track, outgoing);
    channel = local?.channel ?? pc.createDataChannel("oai-events");
    channel.onclose = () => closing ? finish() : finish(connectionError, true);
    channel.onerror = () => finish(connectionError, true);
    channel.onmessage = ({ data }) => {
      if (ended) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event?.type === "session.closed") return finish();
      if (closing) return;
      if (event?.type === "session.started" && !ready) {
        ready = true;
        lastActivity = Date.now();
        clearTimeout(timer);
        idle = window.setInterval(checkIdle, 2000);
        opening?.accepted();
        call.connected();
        meter = monitorLivePlayback(pc, player, call.playback, call.timing, (level, playable) => {
          floor?.remote(level);
          call.remoteLevel?.(level, playable);
        },call.inputLevel);
      } else if (event?.type === "error" || event?.type === "session.error") {
        // Optional silent context must never tear down a healthy primary call.
        if (event.type === "error" && typeof event.error?.client_event_id === "string" &&
            /^(language_cue_|fact_result_|desk_floor_|counter_step_)/.test(event.error.client_event_id)) return;
        finish("語音服務暫時無法使用。", true);
      } else if (ready && (event?.type === "session.input_transcript.delta" ||
                   event?.type === "session.output_transcript.delta") && typeof event.delta === "string" && event.delta) {
        if (typeof event.event_id === "string" && event.event_id) {
          if (captionIds.has(event.event_id)) return;
          captionIds.add(event.event_id);
          if (captionIds.size > 256) captionIds.delete(captionIds.values().next().value!);
        }
        if (event.type === "session.input_transcript.delta" && floor && !guiding() && !floor.input(event.delta)) return;
        lastActivity = Date.now();
        if (event.delta.trim()) opening?.interrupt();
        if (event.type === "session.input_transcript.delta" && event.delta.trim()) {
          heardGuest=true;
          counter?.input(event.delta);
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
          meter?.caption();
          if (event.delta.trim()) checks.output();
        } else if(!trial) checks.input(event.delta, event.start_ms, event.end_ms);
        call.caption(event.type === "session.input_transcript.delta" ? "guest" : "assistant", event.delta, event.start_ms, event.end_ms);
      } else if (ready && event?.type === "response.event") {
        lastActivity = Date.now();
        const inner = event.event;
        if (trial && !inventoryTrial) return;
        if (inner?.type === "response.output_item.done" && inner.item?.type === "function_call") {
          void dispatch(inner.item);
        } else if (inner?.type === "response.failed") {
          finish("目前無法完成查詢，請聯絡櫃檯。", true);
        }
      }
    };
    const selection=deskWelcome ? undefined : opening?.select();
    if(!local)await pc.setLocalDescription(await pc.createOffer());
    // An unavailable ringtone must never block the call.
    const [, , selected]=await Promise.all([gatherIce(pc, abort.signal), Promise.race([firstRing, dial]), selection]);
    // No playback or 160 ms audio check on the critical path for face wake.
    openingMode=deskWelcome && opening ? await opening.select() : selected ?? "cloud";
    if (ended || closing) return;
    if(opening && !call.autoWake) void dial.then(()=>opening?.afterRings(openingMode));
    launch?.mark("offer");
    const response = await fetch(launch ? "/desk-start/session" : inventoryTrial ? "/desk-lookup/live/session" : guideTrial ? "/desk-guide/session" : trial ? "/desk-talk/session" : "/api/web-voice", {
      method: "POST", cache: "no-store", redirect: "error", signal: abort.signal,
      headers: { "Content-Type": "application/json", "X-Nubo-Web-App": "1",
        ...(trial ? {"X-Nubo-Desk-Trial":trial} : {}),
        ...(guideTrial && guiding() ? {"X-Nubo-Guide-Open":"1"} : {}),
        ...(call.selectedLanguage ? {"X-Nubo-Selected-Language":language} : {}),
        ...(openingMode!=="cloud" ? {"X-Nubo-Opening":openingMode} : {}),
        ...(deskWelcome ? {"X-Nubo-Desk-Speaker":"live-v2"} : {}),
        ...(room ? { "X-Nubo-Voice-Room": room } : {}) },
      body: JSON.stringify({ sdp: pc.localDescription?.sdp, language, ...(roomHasMusic(room) ? {hasRoomTrack:true} : {}) }),
    });
    if (!response.ok) {
      if(launch && response.status===429)return finish("測試撥號需間隔 4 秒，每小時最多 18 次。請稍後再試。");
      if(launch && response.status===403)return finish("這個測試連結無效或已到期。");
      if (inventoryTrial && response.status===403) return finish("測試連結已失效，請確認使用完整的語音測試連結。");
      if (inventoryTrial && response.status===429) return finish("語音測試次數較多，請稍後再試。");
      if ([401, 403].includes(response.status)) return finish("請重新登入或確認客房配對。");
      if (response.status === 409) return finish("語音設定已變更，請重新整理。", true);
      return finish("語音服務暫時無法連線。", true);
    }
    launch?.mark("reply");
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
      headers: { "Content-Type": "application/json", "X-Nubo-Web-App": "1",
        ...(room ? { "X-Nubo-Voice-Room": room } : {}) },
      body: JSON.stringify({ handle: languageHandle, language: choice }),
    });
    return response.ok && !ended && !closing;
  }
  let counterSeq = 0;
  function guideStep(view: GuideView) {
    if (!ready || closing || ended || !guiding() || counter?.read() !== view) return false;
    return send({type:"session.commentary.append", delegation_id:null,
      event_id:"counter_step_" + ++counterSeq, content:nextAction(view)});
  }
  return Object.assign(stop, { chooseLanguage, guideStep });
}

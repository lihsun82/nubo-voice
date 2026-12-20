"use client";
import { useEffect, useRef, useState } from "react";
import SongPreview from "./SongPreview";
import { DeskLipClock } from "@/lib/nubo-v5-timing";
import { DeskGaze } from "@/lib/nubo-desk-gaze";
import { DeskSpeech, type DeskFace, type GateStatus } from "@/lib/nubo-desk-speech";
import { DeskMicrophone } from "@/lib/nubo-desk-microphone";
import { DeskCallPresence, FaceWakeGate } from "@/lib/nubo-face-wake-gate";
import { startLiveCall } from "@/lib/nubo-live-connection";
import { NuboDeskMicControl } from "@/components/NuboDeskMicControl";
import "./talk.css";
import {VisionSpeech,defaults,type Tracked,type Tuning} from "./vision/speaker";
import {Monitor,idle} from "./vision/monitor";
import "./vision/panel.css";

type State="local"|"request"|"init"|"idle"|"camera"|"dial"|"call"|"closing"|"standby";
type Turn="ready"|"listening"|"pause"|"waiting";
type Lab={listen:()=>void;back:()=>void;arm:()=>void;call:()=>void;standby:()=>void;end:()=>void;play:()=>void};
export default function Talk({vision=false,localOnly=false}:{vision?:boolean;localOnly?:boolean}){
  const [monitor]=useState(()=>new Monitor({beams:vision && localOnly}));
  const [info,setInfo]=useState(idle);
  const [prefs,setPrefs]=useState<Tuning>({...defaults});
  const settings=useRef<Tuning>({...defaults});
  function adjust(v:Partial<Tuning>){
    Object.assign(settings.current,v);
    setPrefs({...settings.current});
  }
  const frame=useRef<HTMLIFrameElement>(null);
  const player=useRef<HTMLAudioElement>(null);
  const lab=useRef<Lab|null>(null);
  const input=useRef<DeskMicrophone|null>(null);
  const [state,setState]=useState<State>("init");
  const [sampling,setSampling]=useState(false);
  const [found,setFound]=useState(false);
  // This isolated page has no hotel login or connection to the live settings.
  const delay=useRef(15);
  const [remaining,setRemaining]=useState<number|null>(null);
  const [pending,setPending]=useState(false);
  const [gate,setGate]=useState<GateStatus>("waiting");
  const [turn,setTurn]=useState<Turn>("ready");
  const [talking,setTalking]=useState(false);
  const [blocked,setBlocked]=useState(false);
  const [caption,setCaption]=useState("");
  const [error,setError]=useState("");
  const [waitingExit,setWaitingExit]=useState(false);
  const [limited,setLimited]=useState(false);
  const [triggerMs,setTriggerMs]=useState<number|null>(null);
  const [voiceMs,setVoiceMs]=useState<number|null>(null);
  useEffect(()=>{
    if(vision)monitor.publish=setInfo;
    let preview:MediaStream|undefined;
    const ticket=localOnly?"":location.hash.slice(1), portrait=frame.current, audio=player.current!;
    if(!portrait||!audio||(!localOnly&&!/^[0-9a-f]{48}$/.test(ticket))){
      setError("請使用對話中的完整測試連結重新開啟。");return;
    }
    const {port1,port2}=new MessageChannel();
    const ctl=new AbortController(), clock=new DeskLipClock(), gaze=new DeskGaze();
    const video=document.createElement("video");
    video.muted=true; video.playsInline=true;
    let worker:Worker|undefined, camera:MediaStream|undefined, stopCall:(()=>void)|undefined;
    let raf=0,scan=0,guard=0,expiry=0,attempt=0,lastFrame=-Infinity,lastDraw=-Infinity;
    let faces:DeskFace[]=[], meter=0, meterAt=-Infinity, closed=false, phase:State="init";
    let previous="", words="", lastText=-Infinity;
    let presence:DeskCallPresence|undefined,queuedUntil=0;
    let wake=new FaceWakeGate(), heard=false, round=0, allowAt=-Infinity;
    function resetCall(){
      ++round;
      preview?.getTracks().forEach(t=>{t.onended=null;t.stop()});preview=undefined;
      if(vision&&!closed)monitor.clearMic();
      clearTimeout(expiry);
      stopCall=undefined;
      input.current?.stop();input.current=null;
      audio.pause();audio.srcObject=null;
      clock.reset();meter=0;meterAt=-Infinity;presence=undefined;
      words=previous="";lastText=-Infinity;
      queuedUntil=0;
      if(closed)return;
      setRemaining(null);setPending(false);setGate("waiting");setTurn("ready");
      setTalking(false);setBlocked(false);setCaption("");setFound(false);
    }
    // Keep the granted foreground camera and warm worker, never the previous
    // microphone, peer, speaker, caption or floor state. Wait for full close.
    function standby(){
      if(phase!=="call" || !stopCall)return;
      if(vision)monitor.clearMic();
      wake.finishGreeting(performance.now(),heard);
      status("closing");
      presence=undefined;
      setCaption("");setRemaining(null);setBlocked(false);
      stopCall();
    }
    function readyForNext(){
      if(document.hidden || !worker || !camera?.active)return end();
      if(phase!=="closing")wake.finishGreeting(performance.now(),heard);
      resetCall();
      setWaitingExit(wake.waitingForExit);setLimited(wake.limited(performance.now()));setError("");
      status("standby");
      expiry=window.setTimeout(()=>end("待命已滿 90 秒，鏡頭已關閉。"),90000);
    }
    function status(s:State){phase=s;if(!closed)setState(s)}
    function end(message=""){
      attempt++;queuedUntil=0;
      clearTimeout(scan);clearTimeout(expiry);clearInterval(guard);
      const hang=stopCall;stopCall=undefined;
      const w=worker;worker=undefined;w?.terminate();
      camera?.getTracks().forEach(t=>{t.onended=null;t.stop()});camera=undefined;
      video.pause();video.srcObject=null;
      resetCall();hang?.();
      gaze.clear();faces=[];lastFrame=-Infinity;
      if(vision&&!closed)monitor.reset();
      if(closed)return;
      status("idle");setError(message);setTriggerMs(null);setVoiceMs(null);
    }
    function draw(t:number){
      if(closed)return;
      raf=requestAnimationFrame(draw);
      if(document.hidden || t-lastDraw<35)return;
      lastDraw=t;
      const playing=!audio.muted&&!audio.paused&&t-meterAt<220;
      const pose=clock.sample(t,playing?meter:0,playing,true);
      port1.postMessage({...pose,target:pose.mode==="check"?null:gaze.sample(t),
        mouthSpeed:80,mouthAmount:100,gestures:true});
    }
    function makeMic(id:number){
      const speech=vision?new VisionSpeech(faces,settings.current):new DeskSpeech("smart",faces);
      const mic=new DeskMicrophone(speech,s=>{if(id===round)setGate(s)});
      if(speech instanceof VisionSpeech)monitor.watch(mic,speech);
      mic.speech.observe(faces,lastFrame,performance.now());
      return mic;
    }
    function back(){
      if(phase!=="local"&&phase!=="request")return;
      resetCall();status("camera");
      expiry=window.setTimeout(()=>end("已結束預覽，鏡頭已關閉。"),90000);
    }
    async function listen(){
      if(!vision||phase!=="camera"||document.hidden)return;
      if(faces.length!==1||performance.now()-lastFrame>=500){setError("請一人正對鏡頭後重試。");return;}
      const id=++round;status("request");setError("");
      try {
        const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
        if(id!==round||closed||document.hidden){stream.getTracks().forEach(t=>t.stop());return;}
        preview=stream;
        for(const t of stream.getAudioTracks())t.onended=()=>{if(id===round)end("麥克風已關閉。")};
        if(faces.length!==1||performance.now()-lastFrame>=500){
          back();setError("請一人正對鏡頭，再開始本機試收音。");return;
        }
        const mic=input.current=makeMic(id);
        // No peer connection, remote session, playback or recording in local mode.
        mic.attach(stream);
        presence=new DeskCallPresence();presence.start(performance.now());
        status("local");clearTimeout(expiry);
        expiry=window.setTimeout(()=>end("本機試收音已滿三分鐘。"),180000);
      }catch{if(id===round)end("無法取得麥克風，請確認瀏覽器權限後重試。")}
    }
    function call(arrivalAt?:number){
      if(localOnly || document.hidden || (phase!=="camera" && phase!=="standby") || stopCall)return;
      if(performance.now()<allowAt && arrivalAt===undefined){
        setError("測試站有四秒撥號間隔，請稍後再試。");return;
      }
      // A tap can arrive during a long render. Keep it only for the next
      // fresh single-person observation. Never open a stale microphone.
      if(faces.length!==1 || performance.now()-lastFrame>=500){
        if(arrivalAt!==undefined)return;
        queuedUntil=performance.now()+2400;
        setPending(true);
        return;
      }
      queuedUntil=0;setPending(false);
      const id=++round;
      heard=false;
      let measured=false;
      setTriggerMs(arrivalAt===undefined ? null : Math.round(performance.now()-arrivalAt));
      setVoiceMs(null);setLimited(false);
      const mic=input.current=makeMic(id);
      presence=new DeskCallPresence();presence.start(performance.now());
      status("dial");setError("");
      stopCall=startLiveCall({
        player:audio,room:null,autoWake:true,language:"zh",selectedLanguage:false,
        deskPresence:presence,deskTrial:ticket,deskMic:mic,browsing:()=>false,
        deskInterrupt(){if(id===round){clock.guest();words=previous="";setCaption("");setTalking(false)}},
        deskState(s){if(id===round)setTurn(s)},
        connecting(){},connected(){
          if(id!==round)return;
          // The private trial endpoint rejects requests less than 4 s apart.
          allowAt=performance.now()+4000;
          status("call");
        },
        finished(e){
          if(id!==round || closed)return;
          if(e || phase==="dial")return end("未能維持測試通話，請確認網路與麥克風權限，再重新開始。");
          readyForNext();
        },
        playback(v){if(id===round)setTalking(v)},
        remoteLevel(v,ok){
          if(id!==round)return;
          meter=ok?v??0:0;meterAt=performance.now();
          if(!measured && arrivalAt!==undefined && ok && meter>=.006 && !audio.paused && !audio.muted){
            measured=true;setVoiceMs(Math.round(meterAt-arrivalAt));
          }
        },
        blocked(){if(id===round)setBlocked(true)},
        async execute(){return {ok:false}},
        caption(s,delta,start,finish){
          if(id!==round)return;
          if(s==="guest" && /[\p{L}\p{N}]/u.test(delta))heard=true;
          if(s==="guest")clock.guest();else clock.caption(delta,start,finish,performance.now());
          if(previous!==s||performance.now()-lastText>1800)words="";
          previous=s;lastText=performance.now();words=(words+delta).slice(-76);
          setCaption((s==="guest"?"你　":"NUBO　")+words);
        },
      });
      clearTimeout(expiry);
      expiry=window.setTimeout(()=>end("本輪三分鐘測試已結束，可再次開始。"),180000);
    }
    async function arm(){
      if(phase!=="idle")return;
      status("camera");setError("");
      wake=new FaceWakeGate();
      const id=++attempt;
      const fail=()=>{if(id===attempt)end("無法取得臉部追蹤。請用 Chrome 開啟並允許鏡頭。")};
      try{
        const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:vision?640:360},height:{ideal:vision?480:270},frameRate:{ideal:15}},audio:false});
        if(id!==attempt||document.hidden){stream.getTracks().forEach(t=>t.stop());return;}
        camera=stream;
        stream.getVideoTracks()[0].onended=fail;
        video.srcObject=stream;await video.play();if(id!==attempt)return;
        const w=worker=new Worker(vision?"/desk-face/engine/vision-worker.js?v=21":"/desk-face/engine/wake-worker.js");
        let seen=performance.now(),limit=30000,videoTime=-1;
        const capture=async()=>{
          if(id!==attempt)return;
          try {
            if(document.hidden)return end();
            if(video.readyState<2 || videoTime===video.currentTime){
              scan=window.setTimeout(capture,40);return;
            }
            videoTime=video.currentTime;
            const t=performance.now(), bitmap=await createImageBitmap(video);
            if(id!==attempt){bitmap.close();return;}
            w.postMessage({kind:"frame",t,bitmap,mouth:true,gaze:vision&&monitor.tracker.enabled},[bitmap]);
          }catch{fail()}
        };
        w.onerror=fail;
        w.onmessage=({data})=>{
          if(id!==attempt){data.bitmap?.close();return;}
          if(data.kind==="error")return fail();
          const now=performance.now(); seen=now;
          if(data.kind==="frame"){
            limit=4500;
            if(document.hidden){data.bitmap?.close();return end();}
            if(!Number.isFinite(data.t) || data.t<=lastFrame || data.t>now+10 || !Array.isArray(data.faces)){data.bitmap?.close();return fail();}
            lastFrame=data.t;faces=data.faces;
            const fresh=now-lastFrame<500;
            gaze.observe(faces,lastFrame,now);
            const matched=input.current?.speech.observe(faces,lastFrame,now);
            if(presence){
              presence.observe(matched?[matched]:[],now);
              if(matched)setRemaining(null);
            }
            const valid=fresh && (input.current ? !!matched : faces.length===1 && faces[0].width>=.16 &&
              faces[0].height>=.18 && Math.abs(faces[0].cx-.5)<=.32 && faces[0].cy>=.12 && faces[0].cy<=.9);
            if(vision){
              const main=fresh?(input.current?matched:valid?faces[0]:null):null;
              try{monitor.draw(data.bitmap??video,faces as Tracked[],main??null,now,fresh?data.eyes:undefined,lastFrame);}
              catch{monitor.reset();}
              finally{data.bitmap?.close();}
            }
            setFound(valid);
            if(!fresh)wake.interrupted();
            else if(phase==="dial" || phase==="call")wake.update(faces,lastFrame,true);
            else if(phase==="standby" || phase==="closing"){
              const result=wake.update(faces,lastFrame,false,phase==="closing"?Infinity:allowAt);
              setWaitingExit(wake.waitingForExit);
              setLimited(wake.limited(now));
              if(result.wake && valid && phase==="standby")call(result.arrivalAt);
            }
            if (queuedUntil && valid && now<queuedUntil)call();
            else if(queuedUntil && (faces.length!==1 || now>=queuedUntil)){
              queuedUntil=0;setPending(false);
            }
          }
          scan=window.setTimeout(capture,65);
        };
        w.postMessage({kind:"init",prepareMouth:true});
        expiry=window.setTimeout(()=>end("鏡頭已關閉，請重新開始。"),90000);
        guard=window.setInterval(()=>{
          if(id!==attempt)return;
          const now=performance.now();
          if(now-seen>limit)return fail();
          if(vision)monitor.expireEyes(now);
          if(queuedUntil && now>=queuedUntil){queuedUntil=0;setPending(false);setFound(false)}
          if(!presence)return;
          const reason=presence.check(now,delay.current);
          if(reason==="stalled")return end("鏡頭畫面中斷，通話已結束。");
          if(reason==="absent"){
            if(phase==="local")return end("主講者已離鏡，已停止本機試收音。");
            if(phase!=="call")return end("接通時未偵測到主講者，已取消通話。");
            wake.afterAbsence(now);
            return standby();
          }
          setRemaining(presence.remaining(now,delay.current));
        },100);
      }catch{fail()}
    }
    lab.current={listen,back,arm,call,standby,end,play:()=>void audio.play().then(()=>setBlocked(false)).catch(()=>{})};
    const leave=()=>{if(phase!=="init"&&phase!=="idle")end("離開頁面已結束通話並關閉鏡頭。")};
    const hide=()=>{if(document.hidden)leave()};
    window.addEventListener("pagehide",leave);document.addEventListener("visibilitychange",hide);
    // The local-only entry never loads the private portrait or a live session.
    if(localOnly){
      status("idle");
      return ()=>{
        closed=true;monitor.publish=()=>{};lab.current=null;end();monitor.reset();
        window.removeEventListener("pagehide",leave);document.removeEventListener("visibilitychange",hide);
        port1.close();port2.close();
      };
    }
    const timeout=window.setTimeout(()=>{if(!closed&&!raf)setError("載入較久，請重新整理。")},30000);
    port1.onmessage=({data})=>{
      if(closed||raf)return;
      if(data==="ready"||data==="canvas-ready"){
        clearTimeout(timeout);setError("");status("idle");raf=requestAnimationFrame(draw);
      }else if(data==="failed")setError("目前無法載入人物，請重新開啟。");
    };
    const bind=()=>{if(!closed&&portrait.hasAttribute("srcdoc"))portrait.contentWindow?.postMessage("desk-v5-bind","*",[port2])};
    void fetch("/desk-talk/portrait",{method:"POST",headers:{"X-Nubo-Desk-Trial":ticket},credentials:"omit",
      referrerPolicy:"no-referrer",cache:"no-store",signal:ctl.signal}).then(async r=>{
      if(!r.ok)throw Error("access");
      const html=await r.text();if(closed)return;
      portrait.addEventListener("load",bind,{once:true});portrait.srcdoc=html;
    }).catch(()=>{if(!closed){clearTimeout(timeout);setError("連結無效或已到期，請確認是否使用完整網址。")}});
    return ()=>{
      closed=true;monitor.publish=()=>{};ctl.abort();lab.current=null;end();clearTimeout(timeout);cancelAnimationFrame(raf);
      window.removeEventListener("pagehide",leave);document.removeEventListener("visibilitychange",hide);
      portrait.removeEventListener("load",bind);port1.close();port2.close();
    };
  },[monitor,vision,localOnly]);
  const connected=state==="call";
  const title=state==="init"?(error?"無法啟動":"正在載入 NUBO"):state==="idle"?"試著打斷 NUBO":
    state==="camera"?(found?"已偵測到人臉":"請一人正對鏡頭"):state==="dial"?"正在接通":
    state==="closing"?"已停止收音":state==="standby"?
      (waitingExit?"請先離開鏡頭":limited?"自動迎賓暫停":found?"正在確認下一位":"等候下一位"):
    !found?(remaining===null?"請回到鏡頭前":`請回到鏡頭前 · ${remaining} 秒`):turn==="listening"?"我在聽":turn==="pause"?"等你說完":turn==="waiting"?"已暫停，等你開口":talking?"NUBO 說話中":"請說話";
  if(vision){
    const camera=state!=="idle"&&state!=="init";
    const local=state==="local", listening=local||connected, warm=state==="camera"||state==="standby";
    const paused=state==="closing"||state==="request";
    const active=info.open&&listening;
    const stage=state==="init"?error?"無法開啟":"準備中":!camera?"鏡頭已關閉":local?"本機試收音":state==="request"?"請允許麥克風":
      connected?talking?"NUBO 回覆中":"語音已接通":state==="dial"?"連線中":state==="standby"?"等候下一位":state==="closing"?"結束通話中":found?"已偵測到人臉":"鏡頭已啟動";
    const hint=error||(localOnly?(
      !camera?"開啟鏡頭就能看見雙眼光束。按「校正正視」後看鏡頭約兩秒，再試著看左右兩側。":
      local?"試著邊說話邊移開視線，觀察下方的收音波形。":
      !monitor.tracker.enabled?"視線顯示已關閉，仍可測試嘴型與收音。":
      info.look.busy?"保持頭部穩定，請一直看著鏡頭。":
      info.faces>1?"請一人入鏡。多人同框時不判斷視線。":
      !info.look.ready?"請靠近鏡頭，讓雙眼清楚入鏡，並保持正面光線。":
      !info.look.calibrated?"按「校正正視」後看鏡頭約兩秒。預覽 90 秒後自動關閉。":
      "頭部保持不動，試著看左、右和下方，觀察方向與秒數。"
    ):!camera?"開啟鏡頭，一人入鏡後按「開始雲端通話」，試說「唱首歌給我聽」或「哼一段」。":
      local?"請輪流說話。觀察旁人出聲時，收音指示是否維持關閉。":
      state==="camera"?found?"選擇本機測試或雲端通話。":"請一人靠近鏡頭，讓嘴部清楚入鏡。":
      state==="standby"?"通話已結束，鏡頭待命 90 秒。下一位入鏡時會自動撥號。":
      state==="request"?"本機模式不會建立語音連線。":caption||title);
    const statusText=remaining!==null?"離鏡 "+remaining+" 秒後結束":(listening?info.reason:camera?found?"位置已確認":"尋找主講者":"等待開啟");
    const look=info.look, show=monitor.tracker.enabled;
    const pointer=look.vector??(localOnly?look.transition?.vector:null);
    return <main id="vision-lab">
      <div className="vl-wrap">
        <header className="vl-head">
          <div className="vl-word"><svg width="29" height="29" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M3 11V7a4 4 0 0 1 4-4h4m10 0h4a4 4 0 0 1 4 4v4m0 10v4a4 4 0 0 1-4 4h-4m-10 0H7a4 4 0 0 1-4-4v-4M9 14v4m5-9v14m5-11v8m5-6v4" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/></svg>
          <h1>NUBO <span>Vision {localOnly?"2.1.2":"2.1"}</span></h1></div>
          <span className="vl-tag">{localOnly?"櫃檯本機測試":"原創短歌測試"}</span>
        </header>
        <div className="vl-grid">
          <div className="vl-main">
            <div className="vl-view">
              <canvas ref={el=>{monitor.view=el}} width="800" height="600" aria-label="鏡像預覽與主講者臉部及嘴唇追蹤"/>
              <canvas className="vl-eyes" ref={el=>{monitor.overlay=el}} width="800" height="600" aria-hidden="true"/>
              {!camera&&<div className="vl-guide" aria-hidden="true"><svg width="124" height="145" viewBox="0 0 124 145" fill="none">
                <g stroke="currentColor" strokeLinecap="round" strokeWidth="2">
                  <path d="M2 22V7a5 5 0 0 1 5-5h15m80 0h15a5 5 0 0 1 5 5v15m0 101v15a5 5 0 0 1-5 5h-15m-80 0H7a5 5 0 0 1-5-5v-15"/>
                  <path d="M17 64C17 28 32 13 62 13s45 15 45 51c0 32-21 66-45 66S17 96 17 64Z" opacity=".34" strokeDasharray="2 6"/>
                  <path d="M36 60q6-6 13 0m26 0q6-6 13 0M62 65l-4 13 7 1" opacity=".55"/>
                  <path d="M40 94q13-7 22-4 9-3 22 4-21 18-44 0Zm0 0q22 4 44 0"/></g>
                </svg></div>}
              <div className="vl-camera"><i className={camera?"on":""}/>{stage}</div>
              {camera&&<span className="vl-fps">{info.faces} 人 · {info.fps} FPS</span>}
              <div className="vl-bar">{camera?statusText:"影像僅在本機處理"}</div>
            </div>
            <section className="vl-card vl-look" aria-label="訪客視線">
              <div className="vl-row">
                <h2>視線方向</h2>
                <label>{localOnly?"雙眼雷射":"顯示估計"}<input type="checkbox" role="switch" checked={show}
                  onChange={e=>monitor.toggleEyes(e.target.checked)}/></label>
              </div>
              {show&&<>
                <div className="vl-reading">
                  <div className="vl-dial" aria-hidden="true">{pointer&&<b
                    style={{transform:"translate("+Math.min(20,Math.max(-20,pointer[0]*12))+"px,"+
                      Math.min(20,Math.max(-20,pointer[1]*12))+"px)"}}/>}</div>
                  <div><strong className={look.vector?look.label==="正前方"?"active":"vl-away":""}>
                    {camera?look.label:"等待開啟"}
                  </strong>
                  <p>{look.vector?"持續 "+look.seconds.toFixed(1)+" 秒 · ":""}{look.calibrated?"已校正":look.busy?"請維持正視":"未校正"}</p></div>
                  <button disabled={!camera||!look.ready||look.busy}
                    onClick={()=>monitor.tracker.calibrate(performance.now())}>{look.calibrated?"重新校正":"校正正視"}</button>
                </div>
                <p className="vl-note">{localOnly?
                  "正視時藍光指向鏡頭圖示，偏看時金光跟著視線移動。光束只示意方向，不代表實際注視點，也不影響收音。":
                  "方向以鏡像畫面為準，黃線只示意偏移方向。視線不控制收音、迎賓或掛斷。"}</p>
              </>}
            </section>
            <section className="vl-card vl-action">
              <div className={localOnly?"vl-line vl-local":"vl-line"}>
                <div className="vl-avatar" hidden={localOnly}><iframe title="NUBO 櫃檯人物" sandbox="allow-scripts" ref={frame} referrerPolicy="no-referrer"/></div>
                <div><h2>{local?"只在本機分析":localOnly?"視線與嘴型測試":connected?talking?"NUBO 正在說話":title:"櫃檯語音測試"}</h2>
                <p role="status" className={error?"vl-warn":""}>{hint}</p></div>
              </div>
              {triggerMs!==null&&(connected||state==="dial")&&<p className="vl-note">換人啟動 {triggerMs} 毫秒{voiceMs!==null?" · 首次播音 "+voiceMs+" 毫秒":""}</p>}
              {listening&&input.current&&<NuboDeskMicControl input={input.current} status={gate}/>}
              {blocked&&<button type="button" onClick={()=>lab.current?.play()}>啟用喇叭</button>}
              <div className="vl-buttons">
                {!camera&&<button className="vl-mainbtn" disabled={state!=="idle"||sampling} onClick={()=>lab.current?.arm()}>
                  <svg width="21" height="19" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 5h4l2-3h6l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><circle cx="12" cy="11" r="4"/></svg>開啟鏡頭</button>}
                {state==="camera"&&<button className="vl-mainbtn" disabled={!found||pending} onClick={()=>lab.current?.listen()}>本機試收音</button>}
                {warm&&!localOnly&&<button className={state==="standby"?"vl-mainbtn":""} disabled={!found||pending} onClick={()=>lab.current?.call()}>{pending?"確認人臉中":"開始雲端通話"}</button>}
                {local&&<button className="vl-mainbtn" onClick={()=>lab.current?.back()}>停止試收音</button>}
                {connected&&<button className="vl-mainbtn" onClick={()=>lab.current?.standby()}>掛斷並待命</button>}
                {camera&&<button className="vl-close" onClick={()=>lab.current?.end()}>{listening?"結束並關閉鏡頭":paused||state==="dial"?"取消並關閉":"關閉鏡頭"}</button>}
              </div>
              {!localOnly&&!camera&&<SongPreview ready={state==="idle"} onBusy={setSampling}/>}
            </section>
          </div>
          <div className="vl-side">
            <section className="vl-card vl-meter">
              <div className="vl-row"><h2>嘴型追蹤</h2><span>{info.points?info.points+" 個特徵點":camera?"等待嘴部入鏡":"未啟用"}</span></div>
              <div className="vl-lips"><canvas ref={el=>{monitor.detail=el}} width="640" height="230" aria-label="內外唇特徵點輪廓"/>
                {!info.points&&<div>等待嘴型訊號</div>}</div>
              <div className="vl-row"><h2>麥克風波形</h2><span>{info.db===null?"麥克風關閉":info.db+" dBFS"}</span></div>
              <div className="vl-audio"><canvas ref={el=>{monitor.trace=el}} width="640" height="112" aria-label="麥克風即時音量包絡線"/></div>
              <div className="vl-key"><span><i/>環境輸入</span><span><i className="on"/>放行收音</span><b className={active?"active":""}>{active?(local?"本機放行":"收音中"):listening?"未放行":"未收音"}</b></div>
              <div className="vl-stats">
                <div>聲音與嘴型同步<strong>{info.sync===null?"—":info.sync+"%"}</strong></div>
                <div>主講者信心<strong>{info.evidence}</strong></div>
              </div>
              <p className="vl-note">同步率估算嘴唇動作與收音的時間重疊。信心表示訊號吻合程度，不能辨識身分。</p>
            </section>
            <details className="vl-card vl-controls" open>
              <summary>收音設定<span>僅本次測試</span></summary>
              <div className="vl-seg" role="group" aria-label="切換收音方式">{(["vision","original"] as const).map((mode,i)=>
                <button key={mode} aria-pressed={prefs.mode===mode} onClick={()=>adjust({mode})}>{i?"原版智慧":"Vision 2.0 收音"}</button>)}</div>
              {prefs.mode==="vision"?<>
                <label>收音靈敏度<select value={prefs.sensitivity} onChange={e=>adjust({sensitivity:e.target.value as Tuning["sensitivity"]})}>
                <option value="soft">高 · 輕聲</option><option value="normal">標準</option><option value="noisy">低 · 嘈雜</option></select></label>
                <label>旁人聲音抑制<input type="checkbox" role="switch" checked={prefs.suppress} onChange={e=>adjust({suppress:e.target.checked})}/></label>
                <p className="vl-note">偵測到另一人嘴部也在動時，暫緩自動收音。可按住說話。</p>
              </>:<p className="vl-note">沿用 2.01.9V 智慧收音，輪廓和同步率只供觀察。</p>}
              <label>離鏡自動結束<select disabled={listening||paused||state==="dial"} defaultValue={delay.current} onChange={e=>{delay.current=Number(e.target.value)}}>
                {Array.from({length:13},(_,i)=><option key={i} value={i+3}>{i+3} 秒</option>)}</select></label>
            </details>
          </div>
        </div>
        <footer>{localOnly?"影像、視線與試收音只在本機處理，不會錄製或上傳。切換分頁或離開即停止測試。":"本機試收音不傳送影音。雲端通話只送出放行的聲音，每通最多 3 分鐘，不會發送旅客服務通知。離開頁面即關閉鏡頭。"}</footer>
      </div><audio ref={player} autoPlay hidden/>
    </main>;
  }
  return <main id="desk-talk"><article>
    <header><b>AINUBO <small>X1</small></b><span>櫃檯播音測試　2.01.9V</span></header>
    <div className="portrait"><iframe title="NUBO 櫃檯人物" sandbox="allow-scripts" ref={frame} referrerPolicy="no-referrer"/></div>
    <section>
      <h1 aria-live="polite">{title}</h1>
      <p className="transcript" role="status">{error || caption || (connected?"按住說話，或面向鏡頭直接插話。":
        state==="standby"?(limited?"連續兩次無人回應，請按下方按鈕通話。":"麥克風已關閉。鏡頭短暫無人後，下一位正對鏡頭即可自動通話。"):
        state==="closing"?"正在結束上一通，麥克風已關閉。":state==="dial"?"正在建立新的語音通話。":
        state==="camera"?"首次請按開始通話。之後鏡頭會待命，換人時自動開啟麥克風。":"回覆中短暫轉頭，確認 NUBO 說完後再提問。通話後鏡頭待命 90 秒，下一位入鏡會自動撥號。")}</p>
      {triggerMs!==null && (connected || state==="dial") && <p className="timing">入鏡至啟動 {triggerMs} 毫秒{voiceMs!==null && `　至語音約 ${voiceMs} 毫秒`}</p>}
      {connected&&input.current&&<NuboDeskMicControl input={input.current} status={gate}/>}
      {blocked&&<button type="button" onClick={()=>lab.current?.play()}>啟用喇叭</button>}
      {state==="idle"&&<label style={{display:"block",marginBottom:12}}>離鏡後自動掛斷　<select
        style={{font:"inherit",padding:"3px 8px",borderRadius:8}} defaultValue={delay.current}
        onChange={e=>{delay.current=Number(e.currentTarget.value)}}>
        {Array.from({length:13},(_,i)=><option key={i} value={i+3}>{i+3} 秒</option>)}
      </select></label>}
      {state==="idle"&&<button type="button" onClick={()=>lab.current?.arm()}>開啟鏡頭</button>}
      {connected&&<button type="button" onClick={()=>lab.current?.standby()}>掛斷並待命</button>}
      {(state==="camera"||state==="standby")&&<button type="button" disabled={!found||pending} onClick={()=>lab.current?.call()}>{pending?"正在確認人臉…":"開始通話"}</button>}
      {state!=="init"&&state!=="idle"&&<button className="end" type="button" onClick={()=>lab.current?.end()}>{connected?"結束測試並關閉鏡頭":state==="standby"||state==="closing"?"關閉鏡頭":"取消"}</button>}
      <footer>鏡頭只在本機追蹤，通話語音由雲端處理。<br/>每通最多 3 分鐘，測試不會發出服務通知。</footer>
    </section><audio ref={player} autoPlay hidden/>
  </article></main>;
}

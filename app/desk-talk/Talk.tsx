"use client";
import { useEffect, useRef, useState } from "react";
import { DeskLipClock } from "@/lib/nubo-v5-timing";
import { DeskGaze } from "@/lib/nubo-desk-gaze";
import { DeskSpeech, type DeskFace, type GateStatus } from "@/lib/nubo-desk-speech";
import { DeskMicrophone } from "@/lib/nubo-desk-microphone";
import { DeskCallPresence, FaceWakeGate } from "@/lib/nubo-face-wake-gate";
import { startLiveCall } from "@/lib/nubo-live-connection";
import { NuboDeskMicControl } from "@/components/NuboDeskMicControl";
import "./talk.css";

type State="init"|"idle"|"camera"|"dial"|"call"|"closing"|"standby";
type Turn="ready"|"listening"|"pause"|"waiting";
type Lab={arm:()=>void;call:()=>void;standby:()=>void;end:()=>void;play:()=>void};
export default function Talk(){
  const frame=useRef<HTMLIFrameElement>(null);
  const player=useRef<HTMLAudioElement>(null);
  const lab=useRef<Lab|null>(null);
  const input=useRef<DeskMicrophone|null>(null);
  const [state,setState]=useState<State>("init");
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
    const ticket=location.hash.slice(1), portrait=frame.current, audio=player.current!;
    if(!portrait||!audio||!/^[0-9a-f]{48}$/.test(ticket)){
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
    function call(arrivalAt?:number){
      if(document.hidden || (phase!=="camera" && phase!=="standby") || stopCall)return;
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
      const mic=input.current=new DeskMicrophone(new DeskSpeech("smart",faces),s=>{
        if(id===round)setGate(s);
      });
      mic.speech.observe(faces,lastFrame,performance.now());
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
        const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:360},height:{ideal:270},frameRate:{ideal:15}},audio:false});
        if(id!==attempt||document.hidden){stream.getTracks().forEach(t=>t.stop());return;}
        camera=stream;
        stream.getVideoTracks()[0].onended=fail;
        video.srcObject=stream;await video.play();if(id!==attempt)return;
        const w=worker=new Worker("/desk-face/engine/wake-worker.js");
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
            w.postMessage({kind:"frame",t,bitmap,mouth:true},[bitmap]);
          }catch{fail()}
        };
        w.onerror=fail;
        w.onmessage=({data})=>{
          if(id!==attempt)return;
          if(data.kind==="error")return fail();
          const now=performance.now(); seen=now;
          if(data.kind==="frame"){
            limit=4500;
            if(document.hidden)return end();
            if(!Number.isFinite(data.t) || data.t<=lastFrame || data.t>now+10 || !Array.isArray(data.faces))return fail();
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
          if(queuedUntil && now>=queuedUntil){queuedUntil=0;setPending(false);setFound(false)}
          if(!presence)return;
          const reason=presence.check(now,delay.current);
          if(reason==="stalled")return end("鏡頭畫面中斷，通話已結束。");
          if(reason==="absent"){
            if(phase!=="call")return end("接通時未偵測到主講者，已取消通話。");
            wake.afterAbsence(now);
            return standby();
          }
          setRemaining(presence.remaining(now,delay.current));
        },100);
      }catch{fail()}
    }
    lab.current={arm,call,standby,end,play:()=>void audio.play().then(()=>setBlocked(false)).catch(()=>{})};
    const leave=()=>{if(phase!=="init"&&phase!=="idle")end("離開頁面已結束通話並關閉鏡頭。")};
    const hide=()=>{if(document.hidden)leave()};
    window.addEventListener("pagehide",leave);document.addEventListener("visibilitychange",hide);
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
      closed=true;ctl.abort();lab.current=null;end();clearTimeout(timeout);cancelAnimationFrame(raf);
      window.removeEventListener("pagehide",leave);document.removeEventListener("visibilitychange",hide);
      portrait.removeEventListener("load",bind);port1.close();port2.close();
    };
  },[]);
  const connected=state==="call";
  const title=state==="init"?(error?"無法啟動":"正在載入 NUBO"):state==="idle"?"試著打斷 NUBO":
    state==="camera"?(found?"已偵測到人臉":"請一人正對鏡頭"):state==="dial"?"正在接通":
    state==="closing"?"已停止收音":state==="standby"?
      (waitingExit?"請先離開鏡頭":limited?"自動迎賓暫停":found?"正在確認下一位":"等候下一位"):
    !found?(remaining===null?"請回到鏡頭前":`請回到鏡頭前 · ${remaining} 秒`):turn==="listening"?"我在聽":turn==="pause"?"等你說完":turn==="waiting"?"已暫停，等你開口":talking?"NUBO 說話中":"請說話";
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

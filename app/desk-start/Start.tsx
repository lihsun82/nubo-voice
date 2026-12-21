"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {NuboDeskFaceWake} from "@/components/NuboDeskFaceWake";
import {DeskGaze} from "@/lib/nubo-desk-gaze";
import {DeskLaunch,type LaunchPhase} from "@/lib/nubo-desk-launch";
import {FaceWakeGate,DeskCallPresence} from "@/lib/nubo-face-wake-gate";
import {DeskMicrophone} from "@/lib/nubo-desk-microphone";
import type {DeskFace,DeskMicMode} from "@/lib/nubo-desk-speech";
import {DeskLipClock} from "@/lib/nubo-v5-timing";
import {prepareInstantAudio,type InstantAudio} from "@/lib/nubo-instant-opening";
import {startLiveCall} from "@/lib/nubo-live-connection";
import {VisionSpeech,defaults} from "../desk-talk/vision/speaker";
import "./start.css";

type Times=Partial<Record<LaunchPhase,number>>;
const fmt=(n?:number)=>n===undefined?"—":(n/1000).toFixed(2)+" 秒";
export default function Start(){
  const ticket=useRef(""), frame=useRef<HTMLIFrameElement>(null), player=useRef<HTMLAudioElement>(null);
  const [gaze]=useState(()=>new DeskGaze()),[clock]=useState(()=>new DeskLipClock());
  const level=useRef(0),at=useRef(0),next=useRef<DeskMicMode|null>(null);
  const mic=useRef<DeskMicrophone|null>(null),instant=useRef<InstantAudio|undefined>(undefined);
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false);
  const [status,setStatus]=useState("正在確認測試連結"),[caption,setCaption]=useState("");
  const [times,setTimes]=useState<Times>({}),[baseline,setBaseline]=useState(false);
  const [run,setRun]=useState<{launch:DeskLaunch;wake:FaceWakeGate;presence:DeskCallPresence}|null>(null);
  const last=useRef(0),attempt=useRef(0),timer=useRef(0),hang=useRef<(()=>void)|undefined>(undefined);
  const active=useRef(false);
  const stop=useCallback((message="測試結束，鏡頭與收音已關閉")=>{
    active.current=false;++attempt.current;window.clearTimeout(timer.current);
    const end=hang.current;hang.current=undefined;end?.();mic.current=null;
    const audio=instant.current;instant.current=undefined;
    if(audio)void audio.ctx.close().catch(()=>{});
    clock.reset();level.current=0;gaze.clear();
    setRun(null);setBusy(false);setBlocked(false);setCaption("");setStatus(message);
  },[clock,gaze]);
  const suppressed=useCallback(()=>stop("連續兩次無回應，請重新開始"),[stop]);
  useEffect(()=>{
    const target=frame.current!,audio=player.current!,key=location.hash.slice(1);
    setBaseline(new URLSearchParams(location.search).get("baseline")==="1");
    if(!/^[0-9a-f]{48}$/.test(key)){
      setStatus("請使用完整測試連結");
      const recheck=()=>{if(/^[0-9a-f]{48}$/.test(location.hash.slice(1)))location.reload();};
      window.addEventListener("hashchange",recheck);
      return ()=>window.removeEventListener("hashchange",recheck);
    }
    const {port1,port2}=new MessageChannel(),ctl=new AbortController();
    let raf=0,previous=-Infinity;
    function draw(t:number){
      if(ctl.signal.aborted)return;
      raf=requestAnimationFrame(draw);
      if(document.hidden||t-previous<35)return;
      previous=t;
      const playing=!audio.muted&&!audio.paused&&t-at.current<220;
      const pose=clock.sample(t,playing?level.current:0,playing,true);
      port1.postMessage({...pose,target:gaze.sample(t),mouthSpeed:80,mouthAmount:100,gestures:true});
    }
    port1.onmessage=({data})=>{
      if(!raf && (data==="ready"||data==="canvas-ready"))raf=requestAnimationFrame(draw);
    };
    const bind=()=>{if(!ctl.signal.aborted && target.hasAttribute("srcdoc"))
      target.contentWindow?.postMessage("desk-v5-bind","*",[port2]);};
    void fetch("/desk-start/portrait",{method:"POST",headers:{"X-Nubo-Web-App":"1","X-Nubo-Desk-Trial":key},
      signal:ctl.signal,credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",redirect:"error"})
      .then(async r=>{
        if(!r.ok)throw Error();
        const html=await r.text();
        if(ctl.signal.aborted)return;
        ticket.current=key;target.addEventListener("load",bind,{once:true});target.srcdoc=html;
        setReady(true);setStatus("請正對鏡頭，再按下方按鈕");
      }).catch(()=>{if(!ctl.signal.aborted)setStatus("連結失效或網路中斷，請確認後重試");});
    return ()=>{
      ctl.abort();cancelAnimationFrame(raf);target.removeEventListener("load",bind);
      port1.close();port2.close();stop();
    };
  },[clock,gaze,stop]);

  function start(){
    if(active.current||!ready||!ticket.current||document.hidden)return;
    if(!navigator.mediaDevices?.getUserMedia || !window.Worker || !window.OffscreenCanvas ||
        !window.createImageBitmap || !window.RTCPeerConnection){
      setStatus("請改用新版 Chrome，並允許鏡頭和麥克風");return;
    }
    const id=++attempt.current,zero=performance.now(),marks:Times={};
    active.current=true;setBusy(false);setTimes({});setCaption("");setStatus("正在啟動鏡頭與辨識");
    const launch=new DeskLaunch((phase,now=performance.now())=>{
      if(id!==attempt.current || marks[phase]!==undefined)return;
      marks[phase]=Math.round(now-zero);setTimes({...marks});
      if(phase==="model")setStatus("已就緒，請一人正對鏡頭");
      if(phase==="wake")setStatus("已確認人臉，正在接通語音");
      if(phase==="connected")setStatus("已接通，等候第一聲");
      if(phase==="sound")setStatus("NUBO 已開口");
    },()=>{if(id===attempt.current)stop(document.hidden?"已離開畫面，鏡頭與收音已關閉":"請確認前鏡頭權限與網路後重試");},baseline);
    instant.current=prepareInstantAudio();
    void instant.current?.ctx.resume().catch(()=>{});
    setRun({launch,wake:new FaceWakeGate(!baseline),presence:new DeskCallPresence()});
    timer.current=window.setTimeout(()=>stop("測試時間已到，鏡頭與收音已關閉"),180000);
  }
  function wake(faces:DeskFace[]){
    const audio=player.current;
    if(!run || !active.current || !audio || hang.current || document.hidden)return;
    if(faces.length!==1){stop("請一人正對鏡頭，再按開始");return;}
    const id=attempt.current,guard=mic.current=new DeskMicrophone(new VisionSpeech(faces,defaults),()=>{});
    setBusy(true);
    let words="",speaker="",first:number|undefined,heard=false;
    last.current=-Infinity;
    hang.current=startLiveCall({
      player:audio,room:null,language:"zh",selectedLanguage:false,autoWake:true,instant:instant.current,
      deskPresence:run.presence,deskTrial:ticket.current,launchTrial:run.launch,deskMic:guard,
      browsing:()=>false,connecting(){},
      connected(){if(id===attempt.current)run.launch.mark("connected");},
      finished(error){if(id===attempt.current)stop(error||"測試已結束，鏡頭與收音已關閉");},
      blocked(){if(id===attempt.current)setBlocked(true);},
      playback(){},
      deskInterrupt(){if(id===attempt.current){clock.guest();words="";setCaption("");}},
      remoteLevel(value,playable){
        if(id!==attempt.current)return;
        const now=performance.now();
        level.current=playable?value??0:0;at.current=now;
        // Two audible samples on the playing track. Never use the text or
        // the connection event as a proxy for the first audible word.
        if(!heard && value!==undefined && playable && !audio.muted && !audio.paused && audio.currentTime>0 &&
           value>=.006){
          if(first!==undefined && now-first<=190){run.launch.mark("sound",first);heard=true;}
          else first=now;
        }else first=undefined;
      },
      async execute(){return {ok:false};},
      caption(who,delta,from,to){
        if(id!==attempt.current)return;
        const now=performance.now();
        if(who==="guest")clock.guest();else clock.caption(delta,from,to,now);
        if(who!==speaker||now-last.current>1800)words="";
        speaker=who;last.current=now;words=(words+delta).slice(-70);
        setCaption((who==="guest"?"你　":"NUBO　")+words);
      }
    });
  }
  const duration=(a:LaunchPhase,b:LaunchPhase)=>times[b]===undefined||times[a]===undefined?undefined:times[b]!-times[a]!;
  return <main className="nubo-start">
    <section>
      <header><b>AINUBO <span>錦新館</span></b><small>Vision 2.1.2 · {baseline?"原流程對照":"迎賓測試"}</small></header>
      <div className="ns-portrait"><iframe sandbox="allow-scripts" ref={frame} title="NUBO V5" referrerPolicy="no-referrer"/></div>
      <h1 role="status">{status}</h1>
      <p>{caption || (run?"請自然看著鏡頭，也可以直接開口。":"首次請允許相機和麥克風。授權後再測一次，計時會更準確。")}</p>
      {run ? <button className="ns-end" onClick={()=>stop()}>結束測試</button> :
        <button disabled={!ready} onClick={start}>開始迎賓測試</button>}
      {blocked&&<button onClick={()=>void player.current?.play().then(()=>setBlocked(false)).catch(()=>{})}>點此開啟聲音</button>}
      <div className="ns-metrics" data-face={times.face} data-model={times.model} data-camera={times.camera} data-wake={times.wake}
        data-offer={times.offer} data-reply={times.reply} data-connected={times.connected} data-sound={times.sound}>
        <div><span>按下開始到出聲</span><strong>{fmt(times.sound)}</strong></div>
        <div><span>偵測人臉到出聲</span><strong>{fmt(duration("face","sound"))}</strong></div>
      </div>
      <details><summary>查看各階段耗時</summary>
        <dl>{[["啟動至鏡頭就緒",times.camera],["鏡頭與辨識都就緒",times.model],["首次有效人臉",times.face],
        ["人臉確認",duration("face","wake")],["收音及連線準備",duration("wake","offer")],["語音服務回應",duration("offer","reply")],
        ["建立通話",duration("reply","connected")],["接通後至出聲",duration("connected","sound")]].map(([label,n])=>
          <div key={label}><dt>{label}</dt><dd>{fmt(n as number|undefined)}</dd></div>)}</dl>
        <p>前三項從按下開始計時。出聲依瀏覽器播放中的語音音量估算，包含授權及網路等待。</p>
      </details>
      <footer>僅測迎賓與對話，無法查房或下單。影像只在本機辨識，確認人臉後才開啟麥克風連接雲端語音。離開畫面即停止。</footer>
      <audio ref={player} autoPlay playsInline hidden/>
      {run&&<NuboDeskFaceWake enabled launchTrial={run.launch} gate={run.wake} presence={run.presence}
        gaze={gaze} mic={mic} nextMode={next} onSuppressed={suppressed} busy={busy} manualHangups={0}
        onLeave={()=>{if(active.current)stop(document.hidden?"已離開畫面，鏡頭與收音已關閉":"已離鏡，鏡頭與收音已關閉");}} onWake={wake}/>}
    </section>
  </main>;
}

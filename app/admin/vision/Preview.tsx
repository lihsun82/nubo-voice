"use client";
import {useEffect,useRef,useState} from "react";
import {VisionSpeech,type Tracked,type Tuning} from "@/lib/nubo-desk-vision";
import type {VisionSettings} from "@/lib/nubo-vision-settings";
import {DeskMicrophone} from "@/lib/nubo-desk-microphone";
import {DeskCallPresence} from "@/lib/nubo-face-wake-gate";
import {NuboDeskMicControl} from "@/components/NuboDeskMicControl";
import type {GateStatus} from "@/lib/nubo-desk-speech";
import {Monitor,idle} from "./monitor";
import "./preview.css";

export default function Preview({settings,seconds}:{settings:VisionSettings;seconds:number}){
  const [monitor]=useState(()=>new Monitor());
  const [info,setInfo]=useState(idle);
  const [running,setRunning]=useState(false);
  const [notice,setNotice]=useState("");
  const [mic,setMic]=useState<DeskMicrophone|null>(null);
  const [gate,setGate]=useState<GateStatus>("waiting");
  const [original,setOriginal]=useState(false);
  const stop=useRef<((reason?:string)=>void)|null>(null);
  const tuning=useRef<Tuning>({mode:"vision",sensitivity:settings.sensitivity,suppress:settings.suppress});
  useEffect(()=>{
    Object.assign(tuning.current,{mode:original?"original":"vision",sensitivity:settings.sensitivity,suppress:settings.suppress});
  },[settings,original]);
  useEffect(()=>{
    monitor.publish=setInfo;
    const close=()=>stop.current?.("已停止本機試收音。");
    const hide=()=>{if(document.hidden)close()};
    window.addEventListener("pagehide",close);
    document.addEventListener("visibilitychange",hide);
    return ()=>{
      monitor.publish=()=>{};
      window.removeEventListener("pagehide",close);
      document.removeEventListener("visibilitychange",hide);
      close();
    };
  },[monitor]);

  async function start(){
    if(stop.current||document.hidden)return;
    let stream:MediaStream|undefined,worker:Worker|undefined,input:DeskMicrophone|undefined;
    let frame=0,watch=0,deadline=0,closed=false,stamp=0,seen=performance.now(),last=-1;
    const video=document.createElement("video");
    const presence=new DeskCallPresence();
    function finish(reason=""){
      if(closed)return;
      closed=true;stop.current=null;
      clearTimeout(frame);clearInterval(watch);clearTimeout(deadline);
      worker?.terminate();
      stream?.getTracks().forEach(t=>{t.onended=null;t.stop()});
      video.pause();video.srcObject=null;
      input?.stop();monitor.reset();setMic(null);setGate("waiting");setNotice(reason);setRunning(false);
    }
    const fail=()=>finish("無法啟動，請檢查本機相機、麥克風權限及網路。");
    stop.current=finish;
    setNotice("");setRunning(true);
    deadline=window.setTimeout(()=>finish("本機試收音已滿 3 分鐘，已關閉鏡頭及麥克風。"),180000);
    try{
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:640},height:{ideal:480},frameRate:{ideal:15}},audio:{echoCancellation:true,noiseSuppression:true}});
      if(closed || document.hidden){stream.getTracks().forEach(t=>t.stop());finish();return;}
      stream.getTracks().forEach(t=>{t.onended=fail});
      video.muted=true;video.playsInline=true;video.srcObject=stream;
      await video.play();
      if(closed)return;
      seen=performance.now();
      const w=worker=new Worker("/desk-face/engine/vision-worker.js?v=20");
      async function capture(){
        if(closed)return;
        if(document.hidden)return finish();
        if(video.readyState<2||last===video.currentTime){frame=window.setTimeout(capture,45);return;}
        try{
          last=video.currentTime;
          const t=performance.now(),bitmap=await createImageBitmap(video);
          if(closed){bitmap.close();return;}
          w.postMessage({kind:"frame",t,bitmap},[bitmap]);
        }catch{fail()}
      }
      watch=window.setInterval(()=>{
        const now=performance.now();
        if(now-seen>(stamp?3500:30000))return fail();
        if(input && presence.check(now,seconds))finish("主講者已離鏡或畫面中斷，已停止試收音。");
      },100);
      w.onerror=fail;
      w.onmessage=({data})=>{
        try{
          if(closed)return;
          if(data.kind==="ready"){void capture();return;}
          if(data.kind!=="frame"||!Number.isFinite(data.t)||data.t<=stamp||!Array.isArray(data.faces))return fail();
          stamp=data.t;seen=performance.now();
          const faces=data.faces as Tracked[];
          let main:Tracked|null=null;
          if(!input && stream && faces.length===1 && faces[0].profile?.length===5 && seen-stamp<500){
            const speech=new VisionSpeech(faces,tuning.current);
            main=speech.observe(faces,stamp,seen);
            if(main){
              input=new DeskMicrophone(speech,setGate);
              monitor.watch(input,speech);
              input.attach(stream);setMic(input);presence.start(seen);
            }
          } else if(input)main=input.speech.observe(faces,stamp,seen);
          if(input)presence.observe(main?[main]:[],seen);
          monitor.draw(data.bitmap,faces,main,seen);
          frame=window.setTimeout(capture,65);
        }catch{fail()}
        finally{data.bitmap?.close()}
      };
      w.postMessage({kind:"init"});
    }catch{fail()}
  }
  return <section id="vision-preview">
    <div className="vp-row">
      <button type="button" onClick={()=>running?stop.current?.():void start()}>{running?"停止試收音":"本機試收音"}</button>
      <small>僅測試這台櫃檯，不撥號、不上傳影音。最多 3 分鐘。</small>
    </div>
    {notice && <p role="status">{notice}</p>}
    {running && <>
      <div className="vp-row">
        <b>{mic ? info.reason : info.fps?"請一人正面靠近鏡頭":"正在啟動鏡頭與麥克風…"}</b>
        <span>{info.faces} 人 · {info.fps} FPS</span>
      </div>
      <div className="vp-grid">
        <canvas ref={el=>{monitor.view=el}} width="800" height="600" aria-label="主講者與嘴型追蹤"/>
        <div className="vp-measures">
          <div className="vp-row"><b>嘴型追蹤</b><span>{info.points} 個特徵點</span></div>
          <canvas ref={el=>{monitor.detail=el}} width="640" height="230" aria-label="內外唇輪廓"/>
          <div className="vp-row"><b>麥克風波形</b><span>{info.db===null?"待測":info.db+" dBFS"}</span></div>
          <canvas ref={el=>{monitor.trace=el}} width="640" height="112" aria-label="即時音量"/>
          <div className="vp-row"><span>灰藍為環境音，綠色為放行</span><b>{info.open?"本機放行":"未放行"}</b></div>
        </div>
      </div>
      <div className="vp-row"><span>聲音與嘴型同步　{info.sync===null?"—":info.sync+"%"}</span><span>訊號吻合程度　{info.evidence}</span></div>
      {mic && <NuboDeskMicControl input={mic} status={gate}/>}
      <label className="vp-row">本機比較（不更改正式設定）
        <select aria-label="本機比較" value={original?"original":"vision"} onChange={e=>setOriginal(e.target.value==="original")}>
          <option value="vision">Vision 2.0</option><option value="original">原版智慧</option>
        </select>
      </label>
      <small>同步率只反映嘴唇動作與聲音的時間重疊。無法辨識身分或分離同時說話的聲音。</small>
    </>}
  </section>
}

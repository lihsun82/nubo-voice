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
  const [monitor]=useState(()=>new Monitor({beams:true}));
  const [info,setInfo]=useState(idle);
  const [mode,setMode]=useState<"camera"|"mic"|null>(null);
  const running=mode!==null, cameraOnly=mode==="camera";
  const look=info.look, pointer=look.vector??look.transition?.vector;
  const show=monitor.tracker.enabled;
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
    const close=()=>stop.current?.("已關閉本機預覽。");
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

  async function start(audio:boolean){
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
      input?.stop();monitor.reset();setMic(null);setGate("waiting");setNotice(reason);setMode(null);
    }
    const fail=()=>finish(audio?"無法啟動，請檢查本機相機、麥克風權限及網路。":"無法啟動，請檢查本機相機權限及網路。");
    stop.current=finish;
    setNotice("");setMode(audio?"mic":"camera");
    if(!audio)monitor.toggleEyes(true);
    deadline=window.setTimeout(()=>finish(audio?"本機試收音已滿 3 分鐘，已關閉鏡頭及麥克風。":"預覽已滿 90 秒，已關閉鏡頭。"),audio?180000:90000);
    try{
      // The pairing may have changed since this page was opened.
      const current=await fetch("/api/desk-face/auto-wake",{cache:"no-store",signal:AbortSignal.timeout(5000)});
      if(!current.ok || (await current.json()).pairedDesk!==true){
        finish("無法確認櫃檯配對，請按「重新檢查配對」。");return;
      }
      if(closed)return;
      if(document.hidden){finish();return;}
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:640},height:{ideal:480},frameRate:{ideal:15}},audio:audio?{echoCancellation:true,noiseSuppression:true}:false});
      if(closed || document.hidden){stream.getTracks().forEach(t=>t.stop());finish();return;}
      stream.getTracks().forEach(t=>{t.onended=fail});
      video.muted=true;video.playsInline=true;video.srcObject=stream;
      await video.play();
      if(closed)return;
      seen=performance.now();
      const w=worker=new Worker("/desk-face/engine/vision-worker.js?v=212");
      async function capture(){
        if(closed)return;
        if(document.hidden)return finish();
        if(video.readyState<2||last===video.currentTime){frame=window.setTimeout(capture,45);return;}
        try{
          last=video.currentTime;
          const t=performance.now(),bitmap=await createImageBitmap(video);
          if(closed){bitmap.close();return;}
          w.postMessage({kind:"frame",t,bitmap,gaze:monitor.tracker.enabled},[bitmap]);
        }catch{fail()}
      }
      watch=window.setInterval(()=>{
        const now=performance.now();
        if(now-seen>(stamp?3500:30000))return fail();
        monitor.expireEyes(now);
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
          if(!audio){
            const f=faces[0];
            if(seen-stamp<500 && faces.length===1 && f.width>=.16 && f.height>=.18 &&
              Math.abs(f.cx-.5)<=.32 && f.cy>=.12 && f.cy<=.9)main=f;
          }else if(!input && stream && faces.length===1 && faces[0].profile?.length===5 && seen-stamp<500){
            const speech=new VisionSpeech(faces,tuning.current);
            main=speech.observe(faces,stamp,seen);
            if(main){
              input=new DeskMicrophone(speech,setGate);
              monitor.watch(input,speech);
              input.attach(stream);setMic(input);presence.start(seen);
            }
          } else if(input)main=input.speech.observe(faces,stamp,seen);
          if(input)presence.observe(main?[main]:[],seen);
          monitor.draw(data.bitmap,faces,main,seen,seen-stamp<500?data.eyes:undefined,stamp);
          frame=window.setTimeout(capture,65);
        }catch{fail()}
        finally{data.bitmap?.close()}
      };
      w.postMessage({kind:"init"});
    }catch{fail()}
  }
  return <section id="vision-preview" aria-label="AinuboX1 Vision 2.1.2 · 眼球追蹤模型">
    <div className="vp-row">
      <strong>本機視線預覽</strong>
      {running && <label className="vp-switch">顯示雷射
        <input type="checkbox" role="switch" checked={show} onChange={e=>monitor.toggleEyes(e.target.checked)}/>
      </label>}
    </div>
    <div className="vp-row vp-actions">
      {running?<button type="button" onClick={()=>stop.current?.()}>{cameraOnly?"關閉鏡頭":"停止試收音"}</button>:<>
        <button type="button" onClick={()=>void start(false)}>開啟鏡頭</button>
        <button type="button" onClick={()=>void start(true)}>本機試收音</button>
      </>}
      {running && <span>{info.faces} 人 · {info.fps} FPS</span>}
    </div>
    {!running && <small>只看視線請開啟鏡頭，90 秒後自動關閉。選「本機試收音」才會開啟麥克風，最多 3 分鐘。影音只在本機處理，不撥號、不上傳。</small>}
    {notice && <p role="status">{notice}</p>}
    {running && <>
      <div className="vp-row">
        <b>{cameraOnly?(info.fps?"僅開啟鏡頭，麥克風已關閉":"正在啟動鏡頭…"):(mic?info.reason:info.fps?"請一人正面靠近鏡頭":"正在啟動鏡頭與麥克風…")}</b>
      </div>
      <div className="vp-grid">
        <div className="vp-view">
          <canvas ref={el=>{monitor.view=el}} width="800" height="600" aria-label="主講者與嘴型追蹤"/>
          <canvas className="vp-rays" ref={el=>{monitor.overlay=el}} width="800" height="600" aria-hidden="true"/>
        </div>
        <div className="vp-measures">
          {show && <div className="vp-look">
            <div className="vp-row">
              <div className="vp-dial" aria-hidden="true">{pointer&&<i style={{transform:
                "translate("+Math.min(18,Math.max(-18,pointer[0]*11))+"px,"+Math.min(18,Math.max(-18,pointer[1]*11))+"px)"}}/>}</div>
              <div className="vp-result">
                <b className={look.vector&&look.label!=="正前方"?"vp-side":""}>{look.label}</b>
                <small>{look.vector?look.seconds.toFixed(1)+" 秒 · ":""}{look.calibrated?"已校正":look.busy?"校正中":"未校正"}</small>
              </div>
              <button type="button" disabled={!look.ready||look.busy} onClick={()=>monitor.tracker.calibrate(performance.now())}>
                {look.calibrated?"重新校正":"校正正視"}
              </button>
            </div>
            <small>按下校正後正視鏡頭約兩秒。藍光代表正視，金光示意偏移方向。視線不控制收音或迎賓。</small>
          </div>}
          <div className="vp-row"><b>AinuboX1 Vision 2.0 · 嘴型追蹤模型</b><span>{info.points} 個特徵點</span></div>
          <canvas ref={el=>{monitor.detail=el}} width="640" height="230" aria-label="內外唇輪廓"/>
          {!cameraOnly && <>
            <div className="vp-row"><b>麥克風波形</b><span>{info.db===null?"待測":info.db+" dBFS"}</span></div>
            <canvas ref={el=>{monitor.trace=el}} width="640" height="112" aria-label="即時音量"/>
            <div className="vp-row"><span>灰藍為環境音，綠色為放行</span><b>{info.open?"本機放行":"未放行"}</b></div>
          </>}
        </div>
      </div>
      {!cameraOnly && <>
      <div className="vp-row"><span>聲音與嘴型同步　{info.sync===null?"—":info.sync+"%"}</span><span>訊號吻合程度　{info.evidence}</span></div>
      {mic && <NuboDeskMicControl input={mic} status={gate}/>}
      <label className="vp-row">本機比較（不更改正式設定）
        <select aria-label="本機比較" value={original?"original":"vision"} onChange={e=>setOriginal(e.target.value==="original")}>
          <option value="vision">AinuboX1 Vision 2.0 · 嘴型追蹤模型</option><option value="original">原版智慧</option>
        </select>
      </label>
      <small>同步率只反映嘴唇動作與聲音的時間重疊。無法辨識身分或分離同時說話的聲音。</small>
      </>}
    </>}
  </section>
}

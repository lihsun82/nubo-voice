"use client";
import { useEffect, useRef, useState } from "react";
import { DeskGaze } from "@/lib/nubo-desk-gaze";
import { DeskLipClock } from "@/lib/nubo-v5-timing";
import "./trial.css";

type Aim = {x:number; y:number};
type Mode = "demo" | "touch" | "camera";

// Same local detector, two-coordinate stream, V5 pose clock and renderer as
// the paired desk. No microphone, reservation, wake, or voice-call actions.
export default function Trial({available}:{available:boolean}) {
  const surface=useRef<HTMLIFrameElement>(null);
  const [ready,setReady]=useState(false);
  const [compat,setCompat]=useState(false);
  const [error,setError]=useState("");
  const [status,setStatus]=useState("正在載入櫃檯人物");
  const [mode,setMode]=useState<Mode>("demo");
  const [checking,setChecking]=useState(false);
  const [tracking,setTracking]=useState(true);
  const marker=useRef<HTMLDivElement>(null);
  const gesture=useRef<Aim>({x:0,y:0});
  const active=useRef<Mode>("demo");
  const enabled=useRef(true);
  const [clock]=useState(()=>new DeskLipClock());
  const [gaze]=useState(()=>new DeskGaze());
  const stop=useRef<()=>void>(()=>{});
  const trial=useRef("");

  useEffect(()=>{
    if (!available) {setError("測試人物尚未就緒，請稍後再試。");return}
    const frame=surface.current;
    if(!frame) return;
    if(!trial.current) trial.current=location.hash.slice(1);
    if (!trial.current) {setError("請從對話裡的完整測試連結開啟。");return}
    // The ticket stays in the URL fragment, not the HTTP request URL.
    const {port1,port2}=new MessageChannel();
    const controller=new AbortController();
    let alive=true,raf=0,last=0,bound=false;
    const fail=(s:string)=>{if(alive){stop.current();setReady(false);setError(s)}};
    // A slow response or a background tab can still finish initializing.
    const timer=window.setTimeout(()=>{
      if (alive && !raf) setStatus("載入時間較長，請稍候或重新整理");
    },22000);
    function tick(ms:number){
      if(!alive)return;
      raf=requestAnimationFrame(tick);
      if(document.hidden || ms-last<40) return;
      last=ms;
      const pose=clock.sample(ms,0,false,true);
      setChecking(pose.mode==="check");
      const aim=active.current==="touch" ? gesture.current : active.current==="camera"
        ? gaze.sample(ms) : {x:.96*Math.sin(ms*.00137), y:.87*Math.sin(ms*.00221)};
      if(marker.current){
        marker.current.style.opacity=aim?"1":"0";
        marker.current.style.left=(50+44*(aim?.x??0))+"%";
        marker.current.style.top=(50+39*(aim?.y??0))+"%";
      }
      setStatus(pose.mode==="check"?"查詢中，維持原動作":!enabled.current?"已暫停跟隨":
        active.current==="camera"?(aim?"已偵測到人臉":"等候前鏡頭偵測人臉"):active.current==="touch"?"手動移動":"自動示範");
      port1.postMessage({...pose,mouthSpeed:80,mouthAmount:100,gestures:true,target:enabled.current && pose.mode!=="check"?aim:null});
    }
    port1.onmessage=({data})=>{
      if (!alive) return;
      if(data==="failed") {clearTimeout(timer);fail("無法啟用人物，請重新開啟測試頁。");return}
      if((data!=="ready" && data!=="canvas-ready")||raf) return;
      setCompat(data==="canvas-ready");
      clearTimeout(timer);setError("");setStatus("自動示範");setReady(true);raf=requestAnimationFrame(tick);
    };
    const bind=()=>{
      if (!alive||bound||!frame.hasAttribute("srcdoc"))return;
      bound=true;
      frame.contentWindow?.postMessage("desk-v5-bind","*",[port2]);
    };
    const hide=()=>{if(document.hidden){stop.current();gaze.clear();clock.reset()}};
    const leave=()=>{stop.current();gaze.clear();clock.reset()};
    document.addEventListener("visibilitychange",hide);
    window.addEventListener("pagehide",leave);
    void fetch("/desk-r2/preview",{method:"POST",credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",
      signal:controller.signal, headers:{"x-nubo-trial":trial.current}}).then(async r=>{
      if(!r.ok){clearTimeout(timer);fail(r.status===403?"請使用對話中的完整測試連結。":"暫時無法載入測試人物。");return}
      const html=await r.text();if(!alive)return;
      frame.addEventListener("load",bind);
      frame.srcdoc=html;
    }).catch(()=>{if(alive){clearTimeout(timer);fail("無法連接櫃檯測試站，請重新整理。")}});
    return ()=>{
      alive=false;stop.current();controller.abort();clearTimeout(timer);cancelAnimationFrame(raf);
      frame.removeEventListener("load",bind);port1.close();port2.close();
      document.removeEventListener("visibilitychange",hide);window.removeEventListener("pagehide",leave);
    };
  },[available,clock,gaze]);

  function switchMode(m:Mode){
    stop.current();gaze.clear();setError("");active.current=m;setMode(m);
  }
  async function camera(){
    if(active.current==="camera"){switchMode("demo");return}
    switchMode("camera");
    let cancelled=false,job=0,deadline=0,stream:MediaStream|undefined,worker:Worker|undefined;
    const video=document.createElement("video");video.muted=true;video.playsInline=true;
    const release=()=>{
      cancelled=true;clearTimeout(job);clearTimeout(deadline);worker?.terminate();video.pause();video.srcObject=null;
      stream?.getTracks().forEach(t=>{t.onended=null;t.stop()});gaze.clear();
      stop.current=()=>{};active.current="demo";setMode("demo");
    };
    stop.current=release;
    const bad=(msg:string)=>{if(!cancelled){release();setError(msg)}};
    const fail=()=>bad("無法啟動臉部偵測，已關閉鏡頭。可改用手動測試。");
    try{
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:320},height:{ideal:240},frameRate:{ideal:12}},audio:false});
      if(cancelled||document.hidden){stream.getTracks().forEach(t=>t.stop());if(!cancelled)release();return}
      stream.getVideoTracks()[0].onended=fail;
      video.srcObject=stream;await video.play();if(cancelled)return;
      const w=worker=new Worker("/desk-face/engine/wake-worker.js");
      const scan=async()=>{
        if(cancelled)return;
        const t=performance.now();
        try{
          const bitmap=await createImageBitmap(video);
          if(cancelled){bitmap.close();return}
          w.postMessage({kind:"frame",t,bitmap,mouth:false},[bitmap]);
        }catch{fail()}
      };
      w.onerror=fail;
      w.onmessage=({data})=>{
        if(cancelled)return;
        clearTimeout(deadline);
        if(data.kind==="error"){fail();return}
        if(data.kind==="frame") gaze.observe(data.faces,data.t,performance.now());
        deadline=window.setTimeout(fail,5000);
        job=window.setTimeout(scan,80);
      };
      deadline=window.setTimeout(fail,30000);w.postMessage({kind:"init",prepareMouth:false});
    }catch{bad("相機未啟用。請用 Chrome 開啟並允許鏡頭，或改用手動測試。")}
  }
  function aim(e:React.PointerEvent<HTMLDivElement>){
    const r=e.currentTarget.getBoundingClientRect();
    const unit=(v:number)=>Math.max(-1,Math.min(1,v));
    gesture.current={x:unit((e.clientX-r.left-r.width/2)/(.44*r.width)),y:unit((e.clientY-r.top-r.height/2)/(.39*r.height))};
  }
  return <main id="r2">
    <article>
      <header><b>AINUBO <small>X1</small></b><span>櫃檯測試　V5 R2{compat?" · 相容模式":""}</span></header>
      <div className="portrait" onPointerDown={e=>{if(!ready)return;switchMode("touch");e.currentTarget.setPointerCapture(e.pointerId);aim(e)}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))aim(e)}}>
        <iframe ref={surface} sandbox="allow-scripts" referrerPolicy="no-referrer" title="NUBO R2 櫃檯人物"/>
        {ready&&<div className="pad" aria-hidden="true"><div ref={marker}/></div>}
      </div>
      <section>
        <h1 aria-live="polite">{!ready&&error?"未載入人物":status}</h1>
        <p>{error || (checking?"移動時仍應看著電腦，約四秒後再看向你。":mode==="camera"?"請面向前鏡頭，緩慢左右移動。":"可在人物上斜向滑動，或開啟前鏡頭。")}</p>
        <fieldset disabled={!ready}>
          <button aria-pressed={mode==="demo"} onClick={()=>switchMode("demo")}>自動示範</button>
          <button aria-pressed={mode==="touch"} onClick={()=>switchMode("touch")}>手動移動</button>
          <button aria-pressed={mode==="camera"} onClick={camera}>{mode==="camera"?"關閉鏡頭":"開啟前鏡頭"}</button>
        </fieldset>
        <fieldset disabled={!ready}>
          <button onClick={()=>{enabled.current=!enabled.current;setTracking(enabled.current)}}>{tracking?"暫停跟隨":"恢復跟隨"}</button>
          <button className="primary" disabled={checking} onClick={()=>{clock.beginLookup("search_nearby")?.()}}>{checking?"查詢中":"模擬查詢"}</button>
        </fieldset>
        <footer>僅測試動作 · 影像留在本機 · 不開啟麥克風</footer>
      </section>
    </article>
  </main>
}

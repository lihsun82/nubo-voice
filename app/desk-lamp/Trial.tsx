"use client";
import {useEffect,useRef,useState} from "react";
import {DeskTrackingLamp,updateLamp} from "@/components/DeskTrackingLamp";
import {DeskMicrophone} from "@/lib/nubo-desk-microphone";
import {VisionSpeech,defaults,type Tracked} from "@/lib/nubo-desk-vision";

import {DeskChange,FaceWakeGate} from "@/lib/nubo-face-wake-gate";
import {deskDaily,signs} from "@/lib/nubo-desk-almanac";
export default function Trial(){
  const [date,setDate]=useState("");
  const [sign,setSign]=useState("獅子");
  const [result,setResult]=useState("");
  const ctx=useRef<AudioContext|null>(null);
  const [elapsed,setElapsed]=useState("");
  const [locks,setLocks]=useState("");
  const video=useRef<HTMLVideoElement>(null);
  const [input,setInput]=useState<DeskMicrophone|null>(null);
  const [note,setNote]=useState("按下開啟後，請允許使用前鏡頭。");
  useEffect(()=>{
    if(!input)return;
    let closed=false,busy=false,stream:MediaStream|undefined,w:Worker|undefined;
    let tick=0,deadline=0,last=-1;
    const v=video.current!;
    const gate=new FaceWakeGate(),change=new DeskChange();
    let talking=false,arrived=-1,count=0,previous=-1;
    let speaker=input.speech;
    const audio=ctx.current;
    let sound:AudioBufferSourceNode|undefined,clip:AudioBuffer|undefined;
    if(audio)void fetch("/audio/nubo-jinxin-welcome-zh-20261128.mp3?v=clear-hello").then(r=>r.arrayBuffer()).then(b=>audio.decodeAudioData(b)).then(b=>{clip=b}).catch(()=>{});
    const close=()=>{
      closed=true; sound?.stop();void audio?.close().catch(()=>{});window.clearInterval(tick);window.clearTimeout(deadline);
      w?.terminate();stream?.getTracks().forEach(t=>t.stop());v.srcObject=null;
    };
    function stop(message:string){
      if(closed)return;
      close();setInput(null);setNote(message);
    }
    const hide=()=>{if(document.hidden)stop("已關閉鏡頭。")};
    const fail=()=>stop("無法啟動鏡頭或追蹤模型。請用 Chrome 開啟並允許相機權限，再試一次。");
    document.addEventListener("visibilitychange",hide);
    async function begin(){
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:320},height:{ideal:240}},audio:false});
      if(closed){media.getTracks().forEach(t=>t.stop());return}
      stream=media;media.getVideoTracks()[0].onended=fail;v.srcObject=media;
      await v.play();if(closed)return;
      setNote("正在載入本機追蹤模型…");
      w=new Worker("/desk-face/engine/wake-worker.js?v=desk-fast2");w.onerror=fail;
      w.onmessage=({data})=>{
        if(closed)return;
        if(data.kind==="error")return fail();
        if(data.kind==="ready"){
          setNote("請一人正對鏡頭，再移出畫面觀察燈色。");
          tick=window.setInterval(async()=>{
            if(busy||v.readyState<2||last===v.currentTime)return;
            busy=true;last=v.currentTime;
            const t=performance.now();
            try{
              const bitmap=await createImageBitmap(v);
              if(closed){bitmap.close();return}
              w?.postMessage({kind:"frame",t,bitmap,lamp:true,vision:true,mouth:true},[bitmap]);
            }catch{fail()}
          },80);
        }
        if(data.kind==="frame"){
          busy=false;
          const now=performance.now(),faces:Tracked[]=data.faces;
          if(now-data.t>500||document.hidden){gate.interrupted();change.reset();return;}
          const match=talking?change.observe(faces,data.t):null;
          if(!faces.length||data.t-previous>350)arrived=-1;
          previous=data.t;
          if(arrived<0&&faces.length)arrived=data.t;
          if(match?.ready){
            gate.finishGreeting(now,true);gate.acceptArrival(match.ready,now);talking=false;change.reset();
            sound?.stop();return;
          }
          const detected=gate.update(faces,data.t,talking);
          if(detected.wake){
            talking=true;count++;speaker=new VisionSpeech(faces,defaults);
            const ms=Math.round(now-arrived);
            setElapsed("第 "+count+" 次迎賓，入鏡至觸發 "+ms+" 毫秒");
            if(clip&&audio?.state==="running"){
              sound?.stop();sound=audio.createBufferSource();sound.buffer=clip;sound.connect(audio.destination);
              sound.start(audio.currentTime+.16);
              setNote("已排定本機問候。請完全離鏡約 2 秒，再讓下一位入鏡。");
            }else setNote("已觸發，音檔尚未就緒。請離鏡再試。");
          }
          const guest=speaker.observe(faces,data.t,now);
          setLocks("臉部 "+faces.length+"　眼球 "+(data.eyeLocks?.some(Boolean)?"✓":"—")+"　嘴型 "+(faces.some(f=>Number.isFinite(f.gap))?"✓":"—"));
          updateLamp(input!,guest?.gap,!!guest && data.eyeLocks?.[faces.indexOf(guest)]===true,data.t,now);
        }
      };
      w.postMessage({kind:"init",prepareMouth:true});
    }
    deadline=window.setTimeout(()=>stop("測試已結束，鏡頭已關閉。"),90000);
    void begin().catch(fail);
    return ()=>{document.removeEventListener("visibilitychange",hide);close()};
  },[input]);
  return <main style={{background:"#090e1a",color:"#f8f4e9",minHeight:"100dvh",padding:"38px 22px",lineHeight:1.6}}>
    <section style={{maxWidth:440,margin:"auto"}}>
      <small style={{color:"#8ddfc8"}}>NUBO　／　櫃檯本機測試</small>
      <h1 style={{fontSize:24}}>迎賓速度與追蹤燈號</h1>
      <video ref={video} muted playsInline autoPlay style={{display:input?"block":"none",width:"100%",maxHeight:"42dvh",transform:"scaleX(-1)",borderRadius:18}}/>
      {input&&<div style={{textAlign:"center",padding:16,background:"#142335",borderRadius:14,marginTop:12}}>追蹤燈號　<DeskTrackingLamp input={input} language="zh" reserve="　　" hint=""/></div>}
      {input&&<><p>{locks}</p><strong style={{color:"#8ddfc8"}}>{elapsed}</strong></>}<p role="status">{note}</p>
      <button type="button" style={{padding:14,width:"100%",fontWeight:700,fontSize:18,color:"#082332",borderRadius:30,background:"#f1ddb0"}} onClick={()=>{
        if(input){setInput(null);setNote("鏡頭已關閉。");return}
        setElapsed("");setLocks("");try{ctx.current=new AudioContext();void ctx.current.resume().catch(()=>{});}catch{}setNote("請允許相機權限。");setInput(new DeskMicrophone(new VisionSpeech([],defaults),()=>{}));
      }}>{input?"關閉鏡頭":"開啟前鏡頭"}</button>
      <p>本機模擬，播放預錄問候。計時只量到觸發，不含播放與雲端通話。</p>
      <small style={{color:"#bac7d7"}}>影像只在本機分析，不錄影、不上傳、不開麥克風。90 秒後或離開頁面即關閉鏡頭。</small>
    <hr style={{margin:"22px 0",opacity:.3}}/>
      <h2 style={{fontSize:20}}>台灣農曆、黃曆與星座</h2>
      <label>星座　<select aria-label="星座" style={{background:"#fff",color:"#142335",borderRadius:10,padding:9,marginBottom:12}} value={sign} onChange={e=>{setSign(e.target.value);setResult("")}}>{signs.map(name=><option key={name} value={name}>{name}座</option>)}</select></label><br/>
      <input aria-label="國曆日期" type="date" value={date} style={{padding:10,color:"#132435",background:"white",borderRadius:10}} onChange={e=>{setResult("");setDate(e.target.value)}}/>
      <button style={{marginLeft:8,padding:10,background:"#8ddfc8",color:"#132435",borderRadius:10}} onClick={()=>{
        const r=deskDaily(date?{solar:date,sign}:{offset:0,sign});
        if(!("lunar" in r))return setResult(r.error);
        const a=r.almanac;
        setResult([r.solar+"　農曆 "+r.lunar,
          "travel" in a ? [a.term,a.term==="冬至"?"冬至吃湯圓，祝您團圓平安。":"",
          "出行　"+a.travel,"動土　"+a.groundbreaking,"黃曆財神方位　"+a.wealthDirection,
          "依 6tail 黃曆，僅供民俗參考。"].filter(Boolean).join("\n"):"黃曆暫時無法確認",
          r.star?.luckyDirection?sign+"座趣味幸運方位　"+r.star.luckyDirection+"\n"+r.star.suggestion+"\n僅供娛樂，非財運預測。":""].join("\n\n"));
      }}>{date?"換算":"查今天"}</button>
      <p style={{whiteSpace:"pre-line",color:"#a9f4e3",lineHeight:1.9}} aria-live="polite">{result}</p>
      <small>留空查今天。支援農曆 2023 至 2032 年。</small>
    </section>
  </main>;
}


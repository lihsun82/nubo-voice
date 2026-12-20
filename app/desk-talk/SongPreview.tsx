"use client";
import {useEffect,useRef,useState} from "react";

export default function SongPreview({ready,onBusy}:{ready:boolean;onBusy:(b:boolean)=>void}){
  const stop=useRef<AbortController|null>(null);
  const [running,setRunning]=useState(false);
  const [info,setInfo]=useState("");
  useEffect(()=>{
    const hide=()=>{if(document.hidden)stop.current?.abort()};
    document.addEventListener("visibilitychange",hide);
    return ()=>{document.removeEventListener("visibilitychange",hide);stop.current?.abort()};
  },[]);
  async function sample(kind:"sing"|"hum"){
    if(!ready||stop.current)return;
    const ctl=new AbortController();
    stop.current=ctl;
    const {signal}=ctl;
    onBusy(true);setRunning(true);setInfo("正在生成，請稍候…");
    let context:AudioContext|undefined;
    try{
      context=new AudioContext();
      const ctx=context;
      signal.addEventListener("abort",()=>{void ctx.close()},{once:true});
      await ctx.resume();
      const res=await fetch("/desk-talk/song-check",{method:"POST",signal,credentials:"omit",cache:"no-store",
        referrerPolicy:"no-referrer",headers:{"X-Nubo-Desk-Trial":location.hash.slice(1),"X-Nubo-Web-App":"1","X-Nubo-Song-Check":kind}});
      if(!res.ok){setInfo(res.status===429?"試聽次數暫時達上限，請稍後再試。":"暫時無法試聽，請稍後重試。");return;}
      const {pcm,caption}=await res.json();
      if(signal.aborted)return;
      const bytes=Uint8Array.from(atob(pcm),ch=>ch.charCodeAt(0));
      const samples=new Int16Array(bytes.buffer);
      const buffer=ctx.createBuffer(1,samples.length,24000);
      buffer.copyToChannel(Float32Array.from(samples,v=>v/32768),0);
      const source=ctx.createBufferSource();
      source.buffer=buffer;
      source.connect(ctx.destination);
      setInfo(caption||"播放中…");
      await new Promise<void>(resolve=>{
        source.onended=()=>resolve();
        signal.addEventListener("abort",()=>resolve(),{once:true});
        source.start();
      });
      if(!caption)setInfo("");
    }catch{if(!signal.aborted)setInfo("無法播放，請再試一次。");}
    finally{
      if(signal.aborted)setInfo("");
      if(context&&context.state!=="closed")void context.close().catch(()=>{});
      stop.current=null;setRunning(false);onBusy(false);
    }
  }
  return <>
    <p className="vl-note">免開鏡頭和麥克風。使用固定問句，每次試聽會使用少量語音額度。</p>
    <div className="vl-buttons">
      {running?<button onClick={()=>stop.current?.abort()}>停止試聽</button>:<>
        <button disabled={!ready} onClick={()=>void sample("sing")}>試聽短歌</button>
        <button disabled={!ready} onClick={()=>void sample("hum")}>試聽哼唱</button>
      </>}
    </div>
    {info&&<p className="vl-note" role="status">{info}</p>}
  </>;
}

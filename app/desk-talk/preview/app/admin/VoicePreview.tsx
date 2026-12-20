"use client";
import {useEffect,useRef,useState} from "react";
import {previewBackup} from "../../lib/nubo-preview-pcm.ts";
import {playPreview,PreviewError} from "../../lib/nubo-preview-player.ts";
import {playMotif} from "../../lib/nubo-signature-tone.ts";
import {STUDIO,type WebVoiceSettings} from "../../lib/nubo-web-voice.ts";
import styles from "./WebVoice.module.css";

type Loader=(settings:WebVoiceSettings,sample:string,signal:AbortSignal)=>Promise<Response>;
const loadSample:Loader=(settings,sample,signal)=>fetch("/api/admin/web-voice/preview",{
  method:"POST",cache:"no-store",redirect:"error",signal,
  headers:{"Content-Type":"application/json","x-nubo-admin-action":"1",Accept:"audio/pcm"},
  body:JSON.stringify({settings,sample})
});

type Job={id:string;controller:AbortController};
export function useVoicePreview(settings:WebVoiceSettings|null,saving:boolean,load:Loader=loadSample){
  const job=useRef<Job|null>(null);
  const [active,setActive]=useState("");
  const [playing,setPlaying]=useState(false);
  const [seconds,setSeconds]=useState(0);
  const [messages,setMessages]=useState<Record<string,string>>({});
  const [clips,setClips]=useState<Record<string,{data:Uint8Array<ArrayBuffer>;backup:boolean}>>({});
  const [backupPlaying,setBackupPlaying]=useState(false);
  const tell=(id:string,text:string)=>setMessages(m=>({...m,[id]:text}));
  function cancel(reason:string){
    const current=job.current;
    if(!current)return;
    job.current=null;
    current.controller.abort();
    setActive("");setPlaying(false);
    tell(current.id,reason);
  }
  function reset(){
    cancel("");
    setMessages({});setClips({});
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)cancel("已切換分頁，試聽已停止。")};
    document.addEventListener("visibilitychange",hide);
    return ()=>{
      document.removeEventListener("visibilitychange",hide);
      const current=job.current;job.current=null;current?.controller.abort();
    };
  },[]);
  useEffect(()=>{
    if(!active||playing)return;
    const t=window.setInterval(()=>setSeconds(n=>n+1),1000);
    return ()=>window.clearInterval(t);
  },[active,playing]);
  async function start(id:string,replay=false){
    if(!settings?.enabled||saving||job.current)return;
    const controller=new AbortController();
    const current=job.current={id,controller};
    const {signal}=controller;
    let backup=replay&&!!clips[id]?.backup;
    setBackupPlaying(backup);
    setActive(id);setSeconds(0);setPlaying(false);tell(id,"");
    const timer=window.setTimeout(()=>{
      if(job.current===current)cancel("連線逾時，請重新試聽。");
    },42000);
    try{
      if(id==="motif"){
        setPlaying(true);
        await playMotif((settings.studio??STUDIO).motif,signal);
      }else if(replay&&clips[id]){
        // Native playback is independent of the Web Audio output path.
        const url=URL.createObjectURL(new Blob([clips[id].data],{type:backup?"audio/mpeg":"audio/wav"}));
        const player=new Audio(url);
        try{
          await new Promise<void>((resolve,reject)=>{
            const finish=()=>resolve();
            signal.addEventListener("abort",finish,{once:true});
            player.onended=finish;player.onerror=()=>reject(Error("audio"));
            player.onplaying=()=>{if(job.current===current)setPlaying(true)};
            void player.play().catch(reject);
          });
        }finally{player.pause();player.removeAttribute("src");URL.revokeObjectURL(url);}
      }else{
        await playPreview(s=>load(settings,id,s),signal,
          isBackup=>{if(job.current===current){setBackupPlaying(isBackup);setPlaying(true)}},
          (data,isBackup)=>{if(job.current===current){backup=isBackup;setClips(c=>({...c,[id]:{data,backup}}))}},
          previewBackup(settings.voice,id,(settings.studio??STUDIO).hum));
      }
      if(job.current===current)tell(id,backup?"已播放 Gleam 備用範例，未套用本次語調微調。":id==="motif"?"播放完畢。":"播放完畢。重播不使用額度。");
    }catch(e){
      if(job.current===current)tell(id,e instanceof PreviewError?e.message:
        replay?"無法重播，請檢查分頁靜音及喇叭設定。":"試聽中斷，請檢查網路或音訊權限再試。");
    }finally{
      window.clearTimeout(timer);
      if(job.current===current){job.current=null;setActive("");setPlaying(false);}
    }
  }
  function control(id:string,label:string){
    const mine=id===active;
    return <>
      <button type="button" className={styles.listen} disabled={saving||!!active} onClick={()=>void start(id)}>
        {mine?(playing?"播放中":"準備中…"):"▶　"+label}
      </button>
      {mine&&<button type="button" onClick={()=>cancel("已手動停止試聽。")}>■　停止試聽</button>}
      {!active&&clips[id]&&<button type="button" disabled={saving} onClick={()=>void start(id,true)}>重播{clips[id].backup?"備用範例 · ":""}{label.replace("試聽","")}</button>}
    </>;
  }
  function feedback(id:string){
    const name=id==="hum"?"即興哼唱":id==="motif"?"品牌旋律":"迎賓語";
    const message=active===id?(playing?backupPlaying?"正在播放 Gleam 備用範例…":"正在播放"+name+"…":"正在準備"+name+"，已等候 "+seconds+" 秒。收到聲音就會播放。"):messages[id];
    return <p role="status" className={styles.feedback}>{message}</p>;
  }
  return {control,feedback,active,reset,cancel};
}

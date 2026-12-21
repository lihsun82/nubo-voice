"use client";

import {useEffect,useRef,useState} from "react";
import {NuboDeskAvatar} from "@/components/NuboDeskAvatar";
import {deskAvatarDefaults} from "@/lib/nubo-desk-avatar";
import type {DeskAvatarFeed} from "@/lib/nubo-v5-timing";
import styles from "./Preview.module.css";

type Phase="idle"|"query"|"reply"|"interrupted"|"done";
const lines = {
  idle:"今天還有雙人房嗎？",
  query:"請稍等，我正在確認現在的空房。",
  reply:"查詢完成，這裡是示範回覆。",
  interrupted:"已停止查詢，請繼續說。",
  done:"已回到聆聽畫面。"
};
export default function Preview(){
  const [ticket,setTicket]=useState("");
  const [status,ready]=useState<"loading"|"failed"|"ready">("loading");
  const [phase,setPhase]=useState<Phase>("idle");
  const [checking,setChecking]=useState(false);
  const [cueOnly,setCueOnly]=useState(false);
  const player=useRef<HTMLAudioElement|null>(null);
  const feed=useRef<DeskAvatarFeed|null>(null);
  const prefs=useRef(deskAvatarDefaults);
  const cancel=useRef<(()=>void)|null>(null);
  const busy=phase==="query" || phase==="reply";
  useEffect(()=>{
    const key=location.hash.slice(1);
    if(/^[0-9a-f]{48}$/.test(key)) setTicket(key); else ready("failed");
    function hide(){
      if(document.hidden && cancel.current){
        cancel.current();setPhase("idle");
      }
    }
    document.addEventListener("visibilitychange",hide);
    return ()=>{cancel.current?.();document.removeEventListener("visibilitychange",hide);};
  },[]);
  function start(){
    const actor=feed.current;
    if(!actor || cancel.current || status!=="ready") return;
    actor.guest();
    setPhase("query");
    // Same input contract as the desk. No network query or synthetic voice.
    if(cueOnly) for (const word of ["請稍等，我","正在確","認現在的空房。"]) actor.segment(word);
    const finish=cueOnly ? undefined : actor.beginLookup("pms_check_availability");
    let frame=0;
    const timer=window.setTimeout(()=>{
      finish?.();
      setPhase("reply");
      actor.segment(lines.reply,0,1600);
      const t0=performance.now();
      const mouth = (t:number) => {
        const dt=t-t0;
        if(dt<1600) {
          actor.opening?.(.012+.073*Math.abs(Math.sin(dt*.016)*Math.cos(dt*.004)));
          frame=requestAnimationFrame(mouth);
        } else {
          actor.reset();
          cancel.current=null;
          setPhase("done");
        }
      }
      mouth(t0);
    },12000);
    cancel.current=()=>{
      clearTimeout(timer);cancelAnimationFrame(frame);
      actor.reset();finish?.();cancel.current=null;
    };
  }
  const failed=status==="failed";
  const state=failed?"無法載入":status!=="ready"?"人形載入中":checking?"正在查詢資料…":
    phase==="reply"?"AI 管家正在回覆…":"正在聆聽您的語音…";
  return <main className={styles.page}>
    <section className={styles.content}>
      <header><div>AINUBO <b>HOTEL</b></div><span>錦新館　／　測試版</span></header>
      <h1>櫃檯查詢動態</h1>
      <div className={styles.badge} role="status" data-check={checking}><i/>{state}</div>
      <div className={styles.actor}>
        {ticket && <NuboDeskAvatar visualTrial={ticket} player={player} feed={feed}
          onVisualReady={ready} preferences={prefs} onChecking={setChecking}>
          <span>{failed?"請確認測試連結":"NUBO"}</span>
        </NuboDeskAvatar>}
      </div>
      <div className={styles.line}>
        <span>{failed?"提示":phase==="idle"?"旅客":"NUBO"}</span>
        <p>{failed?"請用完整測試連結重新開啟，並確認網路連線。":lines[phase]}</p>
      </div>
      <div className={styles.modes} role="group" aria-label="選擇模擬情境">
        <button disabled={busy} aria-pressed={!cueOnly} onClick={()=>setCueOnly(false)}>模擬查房</button>
        <button disabled={busy} aria-pressed={cueOnly} onClick={()=>setCueOnly(true)}>重現影片字幕</button>
      </div>
      <button className={styles.start} disabled={status!=="ready"} onClick={()=>{
        if(!busy)start();else{cancel.current?.();setPhase("interrupted");}
      }}>{busy?"模擬旅客插話":phase==="idle"?"播放 12 秒查詢示範":"再播一次"}</button>
      <footer>無聲預覽 · 不開啟鏡頭或麥克風 · 不查詢實際房況</footer>
    </section>
  </main>;
}

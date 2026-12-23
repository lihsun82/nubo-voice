"use client";
import {useEffect,useState,useRef} from "react";
import {NuboLiveVoiceConsole} from "@/components/NuboLiveVoiceConsole";
import {NuboDeskText} from "@/components/NuboDeskText";
import {NuboMultilingualRuntime} from "@/components/NuboMultilingualRuntime";
import {NuboAudioPrimeGuard} from "@/components/NuboAudioPrimeGuard";
import {prepareInstantAudio,preloadInstantAudio,type InstantAudio} from "@/lib/nubo-instant-opening";
import {getNuboKioskLanguage} from "@/lib/nubo-kiosk-language";

export default function DeskTrial(){
  const [state,setState]=useState("checking");
  const [note,setNote]=useState("正在確認測試資格…");
  const invite=useRef("");
  const audio=useRef<InstantAudio|undefined>(undefined);
  useEffect(()=>{
    let active=true;
    const token=invite.current ||= location.hash.slice(1);
    history.replaceState(null,"",location.pathname+location.search);
    const check=async()=>{
      const response=await fetch("/api/desk-live",{method:"POST",headers:{"X-Nubo-Trial":"1"},body:token,cache:"no-store",redirect:"error"});
      if(!active)return;
      if(!response.ok){
        setNote(response.status===409?"請用無痕視窗開啟原連結，保留本機既有配對。":"連結無效或已到期，請從原始測試連結開啟。");
        return;
      }
      void preloadInstantAudio(getNuboKioskLanguage().voiceLanguage).catch(()=>{});
      setNote("");setState("ready");
    };
    void check().catch(()=>{if(active)setNote("測試站暫時無法連線，請重新開啟原連結。");});
    return ()=>{active=false;void audio.current?.ctx.close().catch(()=>{});};
  },[]);
  async function start(){
    setState("request");setNote("請允許使用前鏡頭與麥克風。");
    const a=audio.current=prepareInstantAudio();
    void a?.ctx.resume().catch(()=>{});
    try{
      const permission=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user"},audio:true});
      permission.getTracks().forEach(track=>track.stop());
      setState("live");
    }catch{
      void a?.ctx.close().catch(()=>{});
      setNote("無法啟用鏡頭或麥克風。請用 Chrome 開啟並允許這兩項權限。");setState("ready");
    }
  }
  if(state==="live")return <main className="shell nubo-guest-shell nubo-concierge-shell">
    <NuboAudioPrimeGuard/><NuboMultilingualRuntime/>
    <NuboDeskText><NuboLiveVoiceConsole trial={{audio:audio.current}} room={null} deskFaceAutoWakeEnabled onBackup={()=>location.reload()} /></NuboDeskText>
  </main>;
  return <main style={{minHeight:"100dvh",display:"grid",placeItems:"center",background:"radial-gradient(ellipse at top,#183549,#070d19 68%)",color:"#f3f6fa",padding:24}}>
    <section style={{width:"100%",maxWidth:420,lineHeight:1.75}}>
      <strong style={{color:"#85e3cf",letterSpacing:3}}>NUBO　／　櫃檯測試</strong>
      <h1 style={{fontSize:29,margin:"18px 0 10px"}}>快速迎賓與即時對話</h1>
      <p>請面向鏡頭，聽到問候後直接提問。待機時在本機偵測人臉，啟動通話後會將通過篩選的語音送至雲端 AI。</p>
      <p style={{color:"#b6c9dc"}}>離開鏡頭 15 秒後自動掛斷。關閉此頁即可結束測試。請勿輸入旅客個資。</p>
      <p role="status" style={{color:"#ffe2aa"}}>{note}</p>
      {state==="ready"&&<button onClick={start} style={{width:"100%",padding:17,border:0,borderRadius:18,background:"#8ae6d1",color:"#08283a",fontSize:19,fontWeight:700}}>啟動櫃檯實測</button>}
    </section>
  </main>;
}

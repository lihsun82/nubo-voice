"use client";
import {useEffect,useRef,useState} from "react";
import {openInstantAudio,prepareInstantAudio,preloadInstantAudio} from "@/lib/nubo-instant-opening";

export default function Trial(){
 const [step,setStep]=useState("按一次開始後，請保持安靜，聽三次迎賓。");
 const [results,setResults]=useState<string[]>([]);
 const [busy,setBusy]=useState(false);
 const cancel=useRef<null|(()=>void)>(null);
 useEffect(()=>{const hide=()=>{if(document.hidden)cancel.current?.()};
 document.addEventListener("visibilitychange",hide);return ()=>{document.removeEventListener("visibilitychange",hide);cancel.current?.()}},[]);
 async function test(){
  if(cancel.current)return;
  const audio=prepareInstantAudio();
  if(!audio){setStep("無法啟用音訊，請用新版 Chrome 試一次。");return}
  let ended=false,ctrl=new AbortController();
  const ctx=audio.ctx;
  function stop(message:string){
    if(ended)return;
    ended=true;ctrl.abort();void ctx.close().catch(()=>{});cancel.current=null;setBusy(false);setStep(message);
  }
  cancel.current=()=>stop("已停止。");
  setBusy(true);setResults([]);setStep("正在準備原迎賓音檔…");
  const wait=(t:number)=>new Promise(resolve=>setTimeout(resolve,t));
  try{
   const clip=await Promise.race([Promise.all([preloadInstantAudio("zh"),ctx.resume(),audio.moduleReady]).then(r=>r[2]?r[0]:undefined),wait(8500).then(()=>undefined)]);
   if(!clip||ended)return stop("載入失敗，請確認網路與播放權限。");
   for(const label of ["安靜入鏡","模擬短暫聲響","下一位旅客"]){
    if(ended)return;
    ctrl=new AbortController();setStep(label+" · 請聽問候是否完整");
    const dest=ctx.createMediaStreamDestination(),tone=ctx.createOscillator(),gain=ctx.createGain();
    gain.gain.value=0;tone.connect(gain).connect(dest);tone.start();
    let first=0,last=0;const start=performance.now();
    const opening=await openInstantAudio(audio,dest.stream,{language:"zh",autoWake:true,roomCall:false,signal:ctrl.signal,
      level:v=>{if(v>.005){last=performance.now()-start;first||=last}},caption:()=>{},failure:stop});
    if(ended)return;
    if(!opening)return stop("本機播放未就緒。完整櫃檯會嘗試雲端迎賓。");
    if(label==="模擬短暫聲響"){
      const t=ctx.currentTime;gain.gain.setValueAtTime(.09,t+.012);gain.gain.setValueAtTime(0,t+.114);
    }
    const mode=await opening.select();
    if(ended)return;
    opening.accepted();
    if(mode==="local")await wait(clip.duration*1000+250);
    if(ended)return;
    const line=label+"　"+(mode!=="local"?"需雲端接手":last-first>clip.duration*800?"有音訊 · 起播 "+Math.round(first)+" ms":"音訊不足");
    setResults(list=>[...list,line]);
    ctrl.abort();tone.stop();dest.stream.getTracks().forEach(t=>t.stop());await wait(500);
   }
   stop("測試結束。請以實際聽到的次數和完整度為準。");
  }catch{stop("音訊未能啟動，請確認播放權限後重試。")}
 }
 return <main style={{minHeight:"100dvh",background:"#091624",color:"#f5f8ff",padding:"40px 20px",lineHeight:1.7}}>
 <section style={{maxWidth:470,margin:"auto"}}><small style={{color:"#87e6ce"}}>NUBO　／　櫃檯測試</small>
 <h1 style={{fontSize:25}}>迎賓聲音檢查</h1>
 <p role="status">{step}</p>
 <button style={{width:"100%",borderRadius:28,padding:15,background:"#ffe3aa",color:"#102138",fontWeight:700,fontSize:18}} onClick={()=>busy?cancel.current?.():void test()}>{busy?"停止":"開始檢查"}</button>
 {results.map(r=><p key={r} style={{color:"#8be4d3"}}>{r}</p>)}
 <p>共約 18 秒。測試會模擬三次觸發，使用櫃檯的本機播放程式。全程不開鏡頭、麥克風，也不撥號。偵測到音訊不代表喇叭一定有出聲。</p>
 </section></main>
}

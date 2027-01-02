"use client";
import {useState,useEffect,useRef} from "react";
import {NuboLiveVoiceConsole} from "@/components/NuboLiveVoiceConsole";
import {NuboDeskText} from "@/components/NuboDeskText";
import {NuboMultilingualRuntime} from "@/components/NuboMultilingualRuntime";
import {NuboAudioPrimeGuard} from "@/components/NuboAudioPrimeGuard";
import {prepareInstantAudio,type InstantAudio} from "@/lib/nubo-instant-opening";
import {JJ1Call,requestJJ1,type Notice,message} from "@/lib/jj1-client";
import {keyName,speechFor} from "@/lib/jj1-sci";
import {Frame,Summary} from "./frame";
import StaffCard from "./StaffCard";

type Connected={voice:boolean;voiceReady:boolean;staffEntry?:boolean};
const examples=["今晚兩個人住一晚，有房嗎？","訂單編號零零一二三四五六，我姓林。","訂單編號零零一二三四五七，我姓林。"];
export default function JJ1(){
 const [phase,setPhase]=useState<"loading"|"entry"|"ready"|"speech"|"manual"|"permission">("loading");
 const [access,setAccess]=useState<Connected>();
 const [note,setNote]=useState("");
 const [notice,setNotice]=useState<Notice>({message:""});
 const [call]=useState(()=>new JJ1Call(setNotice));
 const audio=useRef<InstantAudio|undefined>(undefined);
 const [attempt,setAttempt]=useState<string|null>(null);
 useEffect(()=>{
  const ac=new AbortController();
  const code=(attempt??location.hash).split("#").pop()!.trim();
  (async()=>{
    try{
     sessionStorage.removeItem(keyName);
     let info=await requestJJ1<Connected>({op:"connect",code},ac.signal);
     if(code)info=await requestJJ1<Connected>({op:"connect"},ac.signal);
     if(ac.signal.aborted)return;
     if(location.hash)history.replaceState(null,"","/jj1");
     setAccess(info);setNote("");setPhase("ready");
    }catch(e){
     if(ac.signal.aborted)return;
     setNote(message(e));setPhase("entry");
    }
  })();
  return ()=>{ac.abort();call.reset();void audio.current?.ctx.close().catch(()=>{});};
 },[attempt,call]);
 async function start(){
  if(!access?.voice)return;
  setPhase("permission");setNote("");
  try{
   const a=audio.current=prepareInstantAudio();
   void a?.ctx.resume().catch(()=>{});
   const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user"},audio:true});
   s.getTracks().forEach(t=>t.stop());setPhase("speech");
  }catch{
   void audio.current?.ctx.close().catch(()=>{});
   setNote("無法使用鏡頭或麥克風。請在 Chrome 允許使用，或先用按鍵演練。");setPhase("ready");
  }
 }
 function say(words:string){
  call.begin();void call.finish(words);
 }
 if(phase==="speech")return <main className="shell nubo-guest-shell nubo-concierge-shell jj1-live"
  onClickCapture={e=>{if((e.target as Element).closest("a")){e.preventDefault();e.stopPropagation()}}}>
  <NuboAudioPrimeGuard/><NuboMultilingualRuntime/>
  <NuboDeskText><NuboLiveVoiceConsole room={null} deskFaceAutoWakeEnabled onBackup={()=>location.replace("/jj1")}
   trial={{sci:true,orderMode:"practice",independent:true,assist:true,replyFix:true,mask:true,relay:true,cam:true,lock22:true,audio:audio.current,fast:true,shortCue:true}}/></NuboDeskText>
  <button type="button" className="jj1-return" onClick={()=>location.replace("/jj1")}>離開演練</button>
 </main>;
 if(phase==="manual"){
  const v=notice.offer;
  return <Frame>
   <h1>{v?"請確認入住條件":"按鍵演練"}</h1>
   {v?<><p>請核對以下測試資料。確認後將自動前往 SCI 自助入住。</p><Summary view={v}/>
    <button className="jj1-main" onClick={()=>{call.reply(speechFor(v));say(v.order.kind==="booked"?"確認入住":"確認訂房")}}>
     {v.order.kind==="booked"?"確認入住":"確認訂房"}　→</button>
    <button className="jj1-link" onClick={()=>call.reset()}>取消並重選</button></>:
    <><p>輕觸一句旅客的話，試走與語音相同的訂單流程。</p>
     {examples.map((x,i)=><button key={x} className="jj1-sample" disabled={notice.waiting} onClick={()=>say(x)}>
      <small>{["現場訂房　·　待付款","已有訂房　·　已預付","已取消訂單　·　應停止"][i]}</small>{x}</button>)}
     <p role="status" className="jj1-warn">{notice.message}</p>
     <button onClick={()=>{call.reset();setPhase("ready")}} className="jj1-link">返回測試首頁</button></>}
  </Frame>;
 }
 return <Frame>
  <h1>從一句話開始入住</h1>
  {(phase==="loading"||phase==="permission")&&<p role="status">{phase==="permission"?"請允許鏡頭與麥克風。":"正在連線至 SCI 測試站…"}</p>}
  {phase==="ready"&&<>
   <p className="jj1-good">已連接 SCI 測試站　·　Vision 2.2.6</p>
   <div className="jj1-tips"><b>現場訂房</b><p>「今晚兩個人住一晚，有房嗎？」</p>
    <span>聽完報價後說「確認訂房」。</span></div>
   <div className="jj1-tips"><b>已有訂單</b><p>「我已經訂房了，要辦理入住。」</p>
    <span>測試單號 00123456，姓林。核對後說「確認入住」。</span></div>
   {access?.voice?<><p className="jj1-fine">面向鏡頭等候迎賓，戴口罩可按住說話。僅與同意測試者使用，語音會送往雲端辨識，聲紋只在本機暫存。</p>
    <button className="jj1-main" onClick={start}>啟動語音櫃檯　→</button></>:<p className="jj1-fine">{access?.voiceReady?"目前連結限按鍵驗收。":"語音服務尚未就緒，仍可進行按鍵演練。"}</p>}
   <button className="jj1-secondary" onClick={()=>{setNote("");setPhase("manual")}}>按鍵演練　·　免開鏡頭</button>
   {access?.staffEntry&&<StaffCard/>}</>}
  {note&&<p className="jj1-warn" role="alert">{note}</p>}
  {phase==="entry"&&<form onSubmit={e=>{
   e.preventDefault();
   const value=String(new FormData(e.currentTarget).get("code")||"").trim();
   if(!value||value===attempt){setNote("請重新開啟完整的 JJ1 測試連結，或稍後再試。");return;}
   setPhase("loading");setNote("");setAttempt(value);
  }}>
   <label>JJ1 測試邀請碼<input name="code" type="password" placeholder="貼上完整連結或邀請碼" autoComplete="off" required /></label>
   <button type="submit" className="jj1-main">進入演練</button><button type="button" className="jj1-link" onClick={()=>location.reload()}>重新連線</button>
  </form>}
 </Frame>;
}

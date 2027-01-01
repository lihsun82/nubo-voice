"use client";
import {useEffect,useRef,useState} from "react";
import {act,message} from "@/lib/jj1-client";
import {keyName,price,type View} from "@/lib/jj1-sci";
import {Frame,Summary} from "../frame";
const stages={quote:0,order:1,policy:1,documents:2,payment:3,cards:4,complete:4,hold:0};
function back(){sessionStorage.removeItem(keyName);location.replace("/jj1")}
export default function SCI(){
 const [view,setView]=useState<View>();
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const submitting=useRef(false);
 useEffect(()=>{
  const abort=new AbortController();
  const flow=sessionStorage.getItem(keyName);
  if(!flow){setError("沒有可接續的測試訂單，請從 JJ1 語音櫃檯開始。");return}
  void act(flow,"read",0,abort.signal).then(r=>{
    if(!abort.signal.aborted){
     if(r.flow!==flow||r.step==="quote"||!Object.hasOwn(stages,r.step))throw Error("請回到櫃檯確認訂單。");
     setView(r);
    }
   }).catch(e=>{if(!abort.signal.aborted)setError(message(e))});
  return ()=>abort.abort();
 },[]);
 useEffect(()=>{
  if(!view)return;
  const time=setTimeout(back,view.step==="complete"?45000:120000);
  return ()=>clearTimeout(time);
 },[view]);
 async function run(op:string){
  if(!view||submitting.current)return;
  submitting.current=true;setBusy(true);setError("");
  try{
   const r=await act(view.flow,op,view.revision);
   if(op==="clear"){back();return}
   if(r.ref!==view.ref||r.flow!==view.flow||r.revision!==view.revision+1||!Object.hasOwn(stages,r.step))throw Error("請重新讀取訂單狀態。");
   setView(r);
  }catch(e){setError(message(e))}
  finally{setBusy(false);submitting.current=false}
 }
 const btn=(op:string,label:string,cls="jj1-main")=><button className={cls} disabled={busy} onClick={()=>void run(op)}>{label}</button>;
 if(error)return <Frame><h1>演練已暫停</h1><p className="jj1-warn" role="alert">{error}</p>
  <button className="jj1-main" onClick={()=>location.reload()}>重新讀取進度</button>
  <button className="jj1-link" onClick={back}>回到測試櫃檯</button></Frame>;
 if(!view)return <Frame><h1>正在帶入訂單</h1><p role="status">請稍候…</p></Frame>;
 const {step,order:o}=view;
 return <Frame stage={stages[step]}>
  <section aria-live="polite" aria-busy={busy}>
   {step==="order"&&<><h1>請確認您的訂單</h1><p className="jj1-good">已從 NUBO 帶入測試訂單</p>
    <Summary view={view}/>{btn("accept","資料正確，下一步　→")}</>}
   {step==="policy"&&<><h1>入住須知</h1><div className="jj1-tips">
    <p>入住時間 16:00 起<br/>退房時間 11:00 前</p>
    <p>全館禁菸，住宿不含早餐。</p></div>
    <p>此為測試流程。下一步使用虛構的證件資料，無須拍照或上傳證件。</p>{btn("policy","已閱讀，繼續演練　→")}</>}
   {step==="documents"&&<><h1>模擬身分驗證</h1>
    <div className="jj1-doc"><span>TEST　／　測試證件</span><b>示範旅客</b><small>虛構資料　·　僅供本次演練</small></div>
    <p>選擇要測試的核對結果。系統不會讀取真實證件。</p>
    {btn("id_pass","模擬驗證通過　→")}{btn("id_fail","測試身分不符","jj1-secondary")}</>}
   {step==="payment"&&<><h1>模擬付款</h1><p className="jj1-good">測試身分已核對</p><Summary view={view}/>
    <p>模擬付款成功後，SCI 會自動開始測試製卡。</p>
    {btn("pay_pass","模擬付款 "+price(o.due)+"　→")}{btn("pay_fail","測試付款失敗","jj1-secondary")}</>}
   {step==="cards"&&<><h1>模擬領取房卡</h1>
    <p className="jj1-good">{o.kind==="booked"?"已核對預付金額，免再次付款":"測試款項已結清"}　·　身分已核對</p>
    <div className="jj1-card"><b>AINUBO</b><small>DEMO　／　無開門功能</small><strong>0{view.cardsTaken+1}　/　02</strong></div>
    <p>已模擬領取 {view.cardsTaken}／2 張，請逐張確認。實體機不會出卡。</p>
    {btn("take","模擬取走第 "+(view.cardsTaken+1)+" 張房卡")}</>}
   {step==="complete"&&<><h1>入住演練完成</h1><p className="jj1-good">測試身分已核對　·　款項已結清　·　模擬領卡 2／2</p>
    <Summary view={view}/><p>此結果只保留在測試站。45 秒後自動返回。</p>{btn("clear","回到語音櫃檯　↺")}</>}
   {step==="hold"&&<><h1>已停止製卡</h1>
    <p className="jj1-warn">{view.reason==="id_fail"?"測試身分不符。":view.reason==="pay_fail"?"模擬付款失敗。":"本次狀態未確認。"}請重新開始演練。</p>
    {btn("clear","重新開始　↺")}</>}
   {step!=="complete"&&step!=="hold"&&btn("clear","結束這次演練","jj1-link")}
   {busy&&<p role="status">正在核對 SCI 回覆…</p>}
  </section>
 </Frame>;
}

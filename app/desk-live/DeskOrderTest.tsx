"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {orderMessage,type DeskAnswer,type DeskOrderMode} from "@/lib/desk-order";
import {submitDeskOrder} from "@/lib/desk-order-client";

const inputStyle:React.CSSProperties={display:"block",width:"100%",fontSize:17,boxSizing:"border-box",padding:"11px 12px",borderRadius:10,border:"1px solid #608097",background:"#0a192a",color:"#fff",marginTop:4};
const button:React.CSSProperties={cursor:"pointer",minHeight:44,border:"1px solid #7094a8",borderRadius:10,padding:"9px 12px",background:"none",color:"#ecf8ff",fontSize:15};
const examples=[["正確","00123456","林"],["錯姓","00123456","陳"],["已取消","00123457","林"],["重複單號","00123458","林"],["已入住","00123459","林"],["非今日","00123460","林"],["館內編號","JX-5432","林"]];
const localTime=(s:string)=>new Date(s).toLocaleTimeString("zh-TW",{timeZone:"Asia/Taipei",hour12:false});
export default function DeskOrderTest({mode,incomplete}:{mode:DeskOrderMode;incomplete:boolean}){
  const practice=mode==="practice";
  const [answer,setAnswer]=useState<DeskAnswer|null>(null);
  const [connection,setConnection]=useState("");
  const [waiting,setWaiting]=useState(false);
  const formRef=useRef<HTMLFormElement>(null);
  const pending=useRef<AbortController|null>(null);
  const resetTimer=useRef<number|undefined>(undefined);
  function clear(){
    window.clearTimeout(resetTimer.current);
    pending.current?.abort();pending.current=null;
    formRef.current?.reset();setWaiting(false);setAnswer(null);setConnection("");
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)clear();};
    document.addEventListener("visibilitychange",hide);
    window.addEventListener("pagehide",clear);
    return ()=>{document.removeEventListener("visibilitychange",hide);window.removeEventListener("pagehide",clear);pending.current?.abort();window.clearTimeout(resetTimer.current);};
  },[]);
  function touched(){
    setAnswer(null);setConnection("");window.clearTimeout(resetTimer.current);resetTimer.current=window.setTimeout(clear,45000);
  }
  function fill(ref:string,name:string){
    const form=formRef.current;
    if(!practice||pending.current||!form)return;
    touched();
    (form.elements.namedItem("sourceOrderNo") as HTMLInputElement).value=ref;
    (form.elements.namedItem("surname") as HTMLInputElement).value=name;
  }
  async function verifyConnection(){
    if(pending.current)return;
    clear();
    const controller=new AbortController();
    pending.current=controller;setWaiting(true);setConnection("正在檢查查單連線…");
    let message="PMS 未回覆有效結果，請暫停查單。";
    try{
      const r=await fetch("/api/desk-live/source-order",{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",
        headers:{"X-Nubo-Desk-Trial":"1","Content-Type":"application/json"},body:JSON.stringify({checkConnection:true}),
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5500)])});
      if(r.status===403)message="測試邀請已失效，請重新開啟連結。";
      else if(r.status===429)message="測試次數已達上限，請稍後再試。";
      else if(r.ok){
        const data=await r.json();
        if(data.connection==="missing")message="PMS 電腦尚未連線。連線後請重新整理 JJ1 測試頁。";
        if(data.connection==="incomplete")message="查單連線設定不完整，已停止查單。";
        if(data.connection==="responded"&&data.asOf&&Number.isFinite(Date.parse(data.asOf)))
          message="PMS 已回應測試查詢（"+localTime(data.asOf)+"）。"+(practice?"請重新整理後再查單。":"請用館方測試單逐筆核對。");
      }
    }catch{/* Show a neutral connection error. */}
    if(pending.current!==controller||controller.signal.aborted)return;
    setConnection(message);pending.current=null;setWaiting(false);
  }
  async function check(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(pending.current||incomplete)return;
    const form=e.currentTarget;
    const data=new FormData(form);
    const controller=new AbortController();
    pending.current=controller;setAnswer(null);setConnection("");setWaiting(true);
    window.clearTimeout(resetTimer.current);
    const values={sourceOrderNo:data.get("sourceOrderNo"),surname:data.get("surname")};
    if(!practice)form.reset();
    const result=await submitDeskOrder(values,mode,controller.signal);
    if(controller.signal.aborted||pending.current!==controller)return;
    pending.current=null;setWaiting(false);setAnswer(result);
    resetTimer.current=window.setTimeout(clear,30000);
  }
  return <section aria-label="訂單核對" style={{padding:"17px 18px",borderRadius:17,background:"#10283e",border:"1px solid #45657b",margin:"15px 0"}}>
    <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap",justifyContent:"space-between"}}>
      <strong style={{color:practice||incomplete?"#ffda96":"#82f4d3",fontSize:15}}>{practice?"PMS 尚未連線":incomplete?"PMS 連線設定不完整":"已設定 PMS · 需逐筆確認"}</strong>
      <button type="button" style={button} disabled={waiting} onClick={verifyConnection}>檢查查單連線</button>
    </div>
    <div aria-live="polite" role="status" style={{fontSize:15,color:"#ffd59a"}}>{connection}</div>
    <h2 style={{fontSize:22,lineHeight:1.4,margin:"10px 0 8px"}}>{practice?"測試單演練":"來源單號＋訂房人姓氏"}</h2>
    {practice?<><p style={{fontSize:15,color:"#d3e5f5",margin:"0 0 10px"}}>PMS 電腦連線後請重新整理。現在僅使用虛構訂單。點選下方案例，再按「核對測試單」。測試站只接收案例代號，不會查詢真實旅客。</p>
      <div style={{display:"flex",gap:7,flexWrap:"wrap",marginBottom:14}}>{examples.map(([label,ref,name])=>
        <button style={{...button,fontSize:14,background:"#17364d"}} disabled={waiting} type="button" key={label} onClick={()=>fill(ref,name)}>{label}</button>)}</div></>:
      <p style={{fontSize:15,color:"#d3e5f5",margin:"0 0 12px"}}>{incomplete?"查單功能暫停，請聯絡管理員。":"只用館方核准的測試訂單。輸入完整通路單號，保留前導零。請勿填寫 PIN 或證件資料。"}</p>}
    {!incomplete&&<form ref={formRef} autoComplete="off" onSubmit={check} onInput={touched}>
      <div style={{display:"grid",gridTemplateColumns:"minmax(0,1.65fr) minmax(0,1fr)",gap:10}}>
        <label style={{minWidth:0,fontSize:15}}>來源單號<input autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={64} disabled={waiting} name="sourceOrderNo" style={inputStyle} required placeholder={practice?"00123456":"平台訂單編號"} /></label>
        <label style={{minWidth:0,fontSize:15}}>訂房人姓氏<input autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={60} disabled={waiting} name="surname" style={inputStyle} required placeholder={practice?"林":"姓氏"} /></label>
      </div>
      <div style={{display:"flex",gap:9,marginTop:12}}>
        <button type="submit" disabled={waiting} style={{...button,flex:1,border:0,fontWeight:700,background:"#8ae6d1",color:"#082237",fontSize:16}}>{waiting?"核對中…":practice?"核對測試單":"即時核對 PMS"}</button>
        <button type="button" onClick={clear} style={button}>清除</button>
      </div>
      <div role="status" aria-live="polite" style={{color:answer?.outcome==="verified"?"#88efc7":"#ffdda2",fontSize:16}}>
        {answer&&<div style={{marginTop:12}}>{answer.asOf&&<b>{answer.via==="pms"?"錦新館 PMS":"測試站"} · {localTime(answer.asOf)}<br/></b>}{orderMessage(answer)}</div>}
      </div>
    </form>}
    <p style={{margin:"12px 0 0",fontSize:14,color:"#b9d3e2"}}>僅核對訂單，不辦理入住、不收款、不製卡。</p>
  </section>;
}

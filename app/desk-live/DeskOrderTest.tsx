"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {orderMessage,type DeskAnswer,type DeskOrderMode} from "@/lib/desk-order";
import {submitDeskOrder} from "@/lib/desk-order-client";

const inputStyle:React.CSSProperties={display:"block",width:"100%",fontSize:16,boxSizing:"border-box",padding:"10px 12px",borderRadius:10,border:"1px solid #608097",background:"#0a192a",color:"#fff",marginTop:3};
export default function DeskOrderTest({mode}:{mode:DeskOrderMode}){
  const practice=mode==="practice";
  const [answer,setAnswer]=useState<DeskAnswer|null>(null);
  const [waiting,setWaiting]=useState(false);
  const formRef=useRef<HTMLFormElement>(null);
  const pending=useRef<AbortController|null>(null);
  const resetTimer=useRef<number|undefined>(undefined);
  function clear(){
    window.clearTimeout(resetTimer.current);
    pending.current?.abort();pending.current=null;
    formRef.current?.reset();setWaiting(false);setAnswer(null);
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)clear();};
    document.addEventListener("visibilitychange",hide);
    return ()=>{document.removeEventListener("visibilitychange",hide);pending.current?.abort();window.clearTimeout(resetTimer.current);};
  },[]);
  async function check(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(pending.current)return;
    const form=e.currentTarget;
    const data=new FormData(form);
    const controller=new AbortController();
    pending.current=controller;setAnswer(null);setWaiting(true);
    window.clearTimeout(resetTimer.current);
    const values={sourceOrderNo:data.get("sourceOrderNo"),surname:data.get("surname")};
    if(!practice)form.reset();
    const result=await submitDeskOrder(values,mode,controller.signal);
    if(controller.signal.aborted||pending.current!==controller)return;
    pending.current=null;setWaiting(false);setAnswer(result);
    resetTimer.current=window.setTimeout(clear,30000);
  }
  return <section aria-label="訂單核對" style={{padding:"17px 18px",borderRadius:17,background:"#10283e",border:"1px solid #45657b",margin:"15px 0"}}>
    <div style={{color:practice?"#ffda96":"#82f4d3",fontSize:14,fontWeight:700}}>{practice?"PMS 即時查單尚未連線":"PMS 即時查單已設定，待查詢核對"}</div>
    <h2 style={{fontSize:21,lineHeight:1.4,margin:"5px 0 8px"}}>{practice?"虛構訂單演練":"核對平台訂單"}</h2>
    <p style={{fontSize:14,color:"#d3e5f5",margin:"0 0 12px"}}>{practice?<>只在本機比對。請用 <b>00123456</b> 和 <b>林</b>，也可改姓測試不符。請勿使用真實旅客資料。</>:"請使用錦新館核准的測試訂單。每次向 PMS 重新核對，不會辦理入住或製卡。"}</p>
    <form ref={formRef} autoComplete="off" onSubmit={check} onInput={()=>{
      setAnswer(null);window.clearTimeout(resetTimer.current);resetTimer.current=window.setTimeout(clear,45000);
    }}>
      <div style={{display:"grid",gridTemplateColumns:"minmax(0,1.65fr) minmax(0,1fr)",gap:10}}>
        <label style={{minWidth:0,fontSize:14}}>平台訂單編號<input autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={64} disabled={waiting} name="sourceOrderNo" style={inputStyle} required placeholder={practice?"00123456":"完整編號"} /></label>
        <label style={{minWidth:0,fontSize:14}}>訂房人姓氏<input autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={60} disabled={waiting} name="surname" style={inputStyle} required placeholder={practice?"林":"姓氏"} /></label>
      </div>
      <div style={{display:"flex",gap:9,marginTop:12}}>
        <button type="submit" disabled={waiting} style={{flex:1,border:0,borderRadius:11,color:"#082237",background:"#c4e8ff",fontSize:16,fontWeight:700,padding:11}}>{waiting?"核對中…":practice?"核對演練資料":"即時核對 PMS"}</button>
        <button type="button" onClick={clear} style={{border:"1px solid #7094a8",borderRadius:11,padding:"10px 16px",background:"none",color:"#ecf8ff",fontSize:15}}>清除</button>
      </div>
      <div role="status" aria-live="polite" style={{color:answer?.outcome==="verified"?"#88efc7":"#ffdda2",fontSize:15}}>
        {answer&&<div style={{marginTop:12}}>{answer.via==="pms" && answer.asOf && <b>錦新館 PMS · {new Date(answer.asOf).toLocaleTimeString("zh-TW",{timeZone:"Asia/Taipei",hour12:false})}<br/></b>}{orderMessage(answer)}</div>}
      </div>
    </form>
  </section>;
}

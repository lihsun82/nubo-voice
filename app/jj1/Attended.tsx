"use client";
import {useEffect,useRef,useState} from "react";
type View={version:number;choices:string[];ref:string;state:string;room?:string;until:number;code?:string;online:boolean;deadline?:number;confirmed?:number;start?:string;end?:string};
const labels:Record<string,string>={
 waiting:"等待 JJ1 配對",paired:"現場選房",requested:"已收到現場確認",reviewing:"正在核對 PMS 房況",
 submitted:"已送出一張工單",taken:"已確認取卡",stopped:"本次已停止",expired:"本次已逾時",uncertain:"請現場核對原工單"
};
const time=(t:number)=>new Date(t).toLocaleTimeString("zh-TW",{hour12:false,timeZone:"Asia/Taipei"});
async function exchange(body:object):Promise<View>{
 const res=await fetch("/api/jj1/onsite",{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",
  headers:{"content-type":"application/json","x-jj1":"T52"},body:JSON.stringify(body),signal:AbortSignal.timeout(6500)});
 if(!res.ok)throw Error(String(res.status));
 return res.json();
}
export default function Attended({desk}:{desk:boolean}){
 const [view,setView]=useState<View|null>(null),[note,setNote]=useState(""),[busy,setBusy]=useState(false);
 const [code,setCode]=useState(""),[room,setRoom]=useState(""),[held,setHeld]=useState(false),[ready,setReady]=useState(false);
 const [preview,setPreview]=useState(false),[reported,setReported]=useState("");
 const [problem,setProblem]=useState("");
 const [candidates,setCandidates]=useState("");
 const [lost,setLost]=useState(false),inflight=useRef(false),seq=useRef(0);
 const storage=desk?"jj1-attended-desk-v3":"jj1-attended-tablet-v3";
 const ref=view?.ref,stage=view?.state;
 const version=useRef(0);
 function show(data:View){
  if(data.state!=="paired"||data.version!==version.current)setProblem("");
  if(data.version!==version.current){
   version.current=data.version;setRoom("");setHeld(false);setReady(false);setPreview(false);
  }
  sessionStorage.setItem(storage,data.ref);
  setView(data);setNote("");setLost(false);
 }
 useEffect(()=>{
  const id=ref||sessionStorage.getItem(storage);
  if(!id||["taken","expired","uncertain","stopped"].includes(stage||""))return;
  let disposed=false;let timer:number;
  async function poll(){
   if(disposed)return;
   const turn=seq.current;
   if(!inflight.current){
    try{const data=await exchange({op:"read",ref:id});
     if(!disposed&&turn===seq.current)show(data);
    }catch(e){
     if(!disposed&&turn===seq.current){
      setNote("連線中斷或配對已失效。請勿重送，先核對原工單。");setLost(true);
      if(e instanceof Error&&["403","404"].includes(e.message)){sessionStorage.removeItem(storage);return}
     }
    }
   }
   if(!disposed)timer=window.setTimeout(poll,3000);
  }
  void poll();
  return ()=>{disposed=true;window.clearTimeout(timer)};
 },[ref,stage,storage]);
 async function send(op:string,fields:object={}){
  if(inflight.current)return;
  inflight.current=true;seq.current++;setBusy(true);setNote("");setProblem("");
  try{show(await exchange({op,...(ref?{ref}:{}),...fields}));setCode("")}
  catch(e){
   if(op==="request"&&e instanceof Error&&["409","412","422","503","403"].includes(e.message)){
    const why:Record<string,string>={"409":"配對狀態已改變，請先核對目前的進度。","412":"選房版本已更新，請重新核對。","422":"房號不在這次的候選清單，請重新核對。","503":"值守櫃檯已離線，請等候恢復。","403":"JJ1 測試登入已逾時，請重新登入。"};
    setProblem("本次確認未送達。"+why[e.message]+"（"+e.message+"）");setPreview(false);
   }else if(ref){setLost(true);setNote("尚未確認回應，請勿再次送出。正在查詢原請求。")}
   else setNote(e instanceof Error&&e.message==="429"?"操作次數過多，請稍候。":"請確認配對碼、櫃檯連線及 JJ1 測試登入仍有效。")
  }finally{inflight.current=false;setBusy(false)}
 }
 const request=()=>{
  if(!view||view.state!=="paired"||!Number.isSafeInteger(view.version)||!preview||!canSelect)return;
  void send("request",{version:view.version,room,attended:ready,reserved:held,single:true});
 };
 const canSelect=!!view?.choices.includes(room)&&!busy&&!lost&&!!view?.online&&held&&ready&&/^[1-9]\d{2,3}$/.test(room);
 const tick={width:22,height:22,minHeight:22,margin:"0 9px 0 0",display:"inline-block",verticalAlign:"middle",accentColor:"#84dccc"};
 return <main className="jj1" data-jj1="T5"><div className="jj1-wrap">
  <header><div><span className="jj1-moon"/><b>AINUBO</b> HOTELS</div><small>JJ1　實卡 T5.2</small></header>
  <div className="jj1-panel">
   <p className="jj1-tag">錦新館　／　{desk?"值守櫃檯":"現場員工"}　／　NUBOMoney</p>
   <h1 aria-live="polite">{stage==="paired"&&desk?"已配對，等待選房":stage==="paired"&&preview?"最後確認":stage?labels[stage]:desk?"接收單次演練":"現場配對"}</h1>
   <div className="jj1-tips"><b>{view?.room?view.room+" 房　·　":""}無單實體房卡　·　1 張　·　10 分鐘</b>
    <p>這張卡可以開房門。</p><span>不辦理入住、不扣款，不可用於自助退房。演練後請收回房卡。</span></div>
   {problem&&<p role="alert" className="jj1-warn">{problem}</p>}
   {!view&&(desk?<><p>只接收一筆現場確認。請保持此頁開啟，並核對已登入本館 PMS。</p>
    <label>已核對的候選空房（用空格分隔）<input value={candidates} onChange={e=>setCandidates(e.target.value)} autoComplete="off"/></label>
    <button className="jj1-main" disabled={busy||!candidates.trim()} onClick={()=>send("listen",{choices:candidates.trim().split(/[,，、\s]+/)})}>開啟本次接收</button></>:
    <form onSubmit={e=>{e.preventDefault();void send("pair",{code})}}>
     <label>本次配對碼<input autoComplete="off" inputMode="numeric" value={code} maxLength={12} placeholder="12 位數字" onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,12))}/></label>
     <button className="jj1-main" disabled={busy||code.length!==12}>配對並選房</button></form>)}
   {desk&&view?.code&&<><p>本次配對碼</p><h2 style={{letterSpacing:"0.09em",fontSize:"clamp(21px,5vw,32px)",fontVariantNumeric:"tabular-nums"}}>{view.code.match(/.{4}/g)?.join(" ")}</h2></>}
   {view&&["waiting","paired"].includes(view.state)&&<p className="jj1-fine">配對與選房至 {time(view.until)}（台灣時間）</p>}
   {!desk&&view?.state==="paired"&&<>
    {!view.online&&<p className="jj1-warn">值守櫃檯離線，無法送出。</p>}
    {view.version>1&&<p className="jj1-warn">上一間房況不符，未送出工單。請重新選房並確認。</p>}
    {!preview?<><p>請從剛核對的空房中，選擇你已保留的測試房。送單前會再核對一次。</p>
     <div role="group" aria-label="候選房號" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(96px,1fr))",gap:9}}>
      {view.choices.map(n=><button key={n} aria-pressed={room===n} style={room===n?{background:"#a2ebd5",color:"#112638"}:{}}
        onClick={()=>{setRoom(n);setHeld(false);setReady(false)}}>{n} 房</button>)}
     </div>
     <p><label><input type="checkbox" checked={held} style={tick} onChange={e=>setHeld(e.target.checked)}/>我有製卡授權，已確認這間房無住客，並保留至演練結束和房卡失效，不會派給旅客。</label></p>
     <p><label><input type="checkbox" checked={ready} style={tick} onChange={e=>setReady(e.target.checked)}/>我在 NUBOMoney 前，卡道及取卡口已清空、沒有人在操作，我會親自收卡。</label></p>
     <button className="jj1-main" disabled={!canSelect} onClick={()=>setPreview(true)}>核對房號及效期</button></>:
    <><h2>{room} 房　／　1 張</h2><p>從 PMS 建單的起始分鐘算起，效期 10 分鐘。送出後由已登入的櫃檯核對房況與製卡，請在機台旁等候。</p>
     <button className="jj1-main" style={{backgroundColor:"#f7d99f"}} disabled={!canSelect} onClick={request}>確認為 {room} 房製作 1 張可開門的房卡</button>
     <button className="jj1-link" disabled={busy||lost} onClick={()=>setPreview(false)}>返回修改</button></>}
   </>}
   {view?.confirmed&&<p>現場已於 {time(view.confirmed)} 確認 {view.room} 房，限一張、10 分鐘。</p>}
   {view?.deadline&&["requested","reviewing"].includes(view.state)&&<p>核對期限 {time(view.deadline)}。請留在機台旁，不要重複送單。</p>}
   {view?.start&&view?.end&&<p>台灣時間　{view.start.replace("T"," ")} 至 {view.end.replace("T"," ")}</p>}
   {stage==="submitted"&&<p>請等候機台送出房卡。若未出卡，請先核對原工單。</p>}
   {stage==="taken"&&<p>請現場核對門鎖並回收卡片。</p>}
   {stage==="uncertain"&&<p>結果未明，請勿重送。請核對機台、卡道和 PMS 原工單。</p>}
   {stage==="requested"&&desk&&<button className="jj1-main" disabled={busy||lost} onClick={()=>send("review")}>接下這一筆核對</button>}
   {desk&&stage==="reviewing"&&<>
    <p>完成既有 PMS 操作後，依真實工單回報。以下按鈕只更新進度。</p>
    <label>PMS 工單起始時間<input type="datetime-local" value={reported} onChange={e=>setReported(e.target.value)}/></label>
    <button disabled={busy||lost||!reported} onClick={()=>send("submit",{start:reported})}>回報 PMS 已接受</button>
    <button disabled={busy||lost} onClick={()=>send("unavailable",{version:view?.version})}>房況不符且未送單，退回 JJ1 重選</button>
    <button disabled={busy||lost} onClick={()=>send("reject")}>未送單，停止演練</button>
   </>}
   {desk&&stage==="submitted"&&<button disabled={busy||lost} onClick={()=>send("taken")}>回報已核實取卡</button>}
   {desk&&["reviewing","submitted"].includes(stage||"")&&<button disabled={busy||lost} onClick={()=>send("uncertain")}>結果不明，停止並核對</button>}
   {["paired","requested","waiting"].includes(stage||"")&&<button className="jj1-link" disabled={busy} onClick={()=>send("stop")}>取消本次演練</button>}
   {!!note&&<p className="jj1-warn" role="alert">{note}</p>}
   {(!stage||["expired","taken","stopped"].includes(stage))&&<button className="jj1-link" onClick={()=>location.replace("/jj1")}>返回測試首頁</button>}
  </div><footer>現場值守演練　·　須以 PMS 工單及機台回報為準</footer>
 </div></main>
}

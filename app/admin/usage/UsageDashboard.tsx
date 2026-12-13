"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {phases,topics,totals,taipeiTime,type DeviceSummary,type UsageSnapshot,type Topic} from "@/lib/nubo-usage";
import css from "./usage.module.css";

const tw=(at:string)=>new Date(at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hourCycle:"h23",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const endpoint="/api/admin/usage";
const name=(d:{role:string;room:string})=>d.role==="admin"?"管理員測試":d.role==="desk"?"櫃檯":d.room+" 房";
const hour=(h:number)=>String(h).padStart(2,"0");
function EditDevice({d,done}:{d:DeviceSummary;done:(saved:boolean)=>void}){
  const [brand,setBrand]=useState(d.brand);
  const [model,setModel]=useState(d.model);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function save(reset=false){
    setBusy(true);
    try{
      const res=await fetch(endpoint,{method:"PATCH",headers:{"Content-Type":"application/json","X-Nubo-Admin-Action":"1"},
        body:JSON.stringify({key:d.key,brand:reset?"":brand.trim(),model:reset?"":model.trim()})});
      if(!res.ok) throw Error();
      done(true);
    }catch{setError("無法儲存，請確認登入狀態及品牌、型號格式。");}
    finally{setBusy(false);}
  }
  return <form className={css.form} onSubmit={e=>{e.preventDefault();void save()}}>
    <strong>{name(d)} · {d.key.slice(0,8)}</strong>
    <label>設備品牌<input maxLength={64} value={brand} placeholder="例如 OPPO" onChange={e=>setBrand(e.target.value)}/></label>
    <label>型號<input maxLength={64} value={model} placeholder="例如 Find N6 (CPH2765)" onChange={e=>setModel(e.target.value)}/></label>
    <small>只填設備資料。房號依配對紀錄顯示。請勿輸入住客姓名或序號。</small>
    <div className={css.flex}><button disabled={busy}>儲存設備</button>
    {d.manual&&<button type="button" disabled={busy} onClick={()=>void save(true)}>恢復自動辨識</button>}
    <button type="button" disabled={busy} onClick={()=>done(false)}>取消</button></div>
    {error&&<span role="alert">{error}</span>}
  </form>;
}

export default function UsageDashboard(){
  const [data,setData]=useState<UsageSnapshot|null>(null);
  const [error,setError]=useState("");
  const [range,setRange]=useState(1);
  const [selected,select]=useState("");
  const [editing,edit]=useState("");
  const [scope,filter]=useState("hotel");
  const generation=useRef(0);
  const refresh=useCallback(async()=>{
    const seq=++generation.current;
    try{
      const res=await fetch(endpoint,{cache:"no-store",signal:AbortSignal.timeout(6500)});
      if(res.status===401||res.status===403){setData(null);location.replace("/admin");return;}
      if(!res.ok)throw Error();
      const value:UsageSnapshot=await res.json();
      if(generation.current===seq){setData(value);setError("");}
    }catch{if(generation.current===seq)setError("連線中斷，畫面保留最後一次資料，正在重試。");}
  },[]);
  useEffect(()=>{
    let pending=false;
    const poll=async()=>{if(document.hidden||pending)return; pending=true;try{await refresh();}finally{pending=false;}};
    void poll(); const timer=setInterval(poll,3000);
    const visible=()=>{if(!document.hidden)void poll();};
    document.addEventListener("visibilitychange",visible);
    return ()=>{generation.current++;clearInterval(timer);document.removeEventListener("visibilitychange",visible);};
  },[refresh]);
  if(!data)return <main className={css.page}><p role="status">{error||"正在讀取設備回報…"}</p><a href="/admin">返回管理後台</a></main>;
  const start=taipeiTime(Date.parse(data.at)-(range-1)*86400000).date;
  const rooms=[...new Set([...data.rooms,...data.devices.map(d=>d.room),...data.days.map(d=>d.room)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh-TW",{numeric:true}));
  const allowed=(d:{role:string;room:string})=>scope==="hotel"?d.role!=="admin":scope.startsWith("room/")?d.role==="room" && d.room===scope.slice(5):scope===d.role;
  const allDays=data.days.filter(d=>d.date>=start && allowed(d));
  const aggregate=(key:string)=>totals(allDays.filter(day=>!key||day.key===key));
  const devices=data.devices.filter(allowed).sort((a,b)=>Number(b.online)-Number(a.online)||name(a).localeCompare(name(b),"zh-Hant",{numeric:true})||a.key.localeCompare(b.key));
  const active=devices.find(d=>d.key===selected);
  const report=aggregate(active?.key||"");
  const high=Math.max(...report.hourly);
  const ranked=(Object.keys(topics) as Topic[]).map(k=>({title:topics[k],n:report.counts[k]||0})).sort((a,b)=>b.n-a.n);
  const max=ranked[0].n;
  const peaks=report.hourly.flatMap((n,h)=>n===high?[hour(h)]:[]);
  const missing=data.rooms.filter(r=>!data.devices.some(d=>d.room===r));
  const shown=devices.filter(d=>!active||d.key===active.key);
  const online=shown.filter(d=>d.online).length;
  const days=Array.from({length:range},(_,i)=>taipeiTime(Date.parse(data.at)-i*86400000).date);
  return <main className={css.page} data-nubo-voice-settings="true"><div className={css.wrap}>
    <header><a href="/admin">‹ 管理後台</a><span className={error?css.warn:css.sync}>{error?"同步中斷":"● 每 3 秒更新"}　{tw(data.at)}</span></header>
    <h1>裝置與需求分析</h1>
    {error&&<p role="alert" className={css.warn}>{error}</p>}
    <div className={css.filters}>
      <label>來源<select value={scope} onChange={e=>{filter(e.target.value);select("");edit("")}}>
        <option value="hotel">櫃檯與客房</option><option value="desk">櫃檯</option><option value="room">客房</option><option value="admin">管理員測試</option>
        <optgroup label="依房號彙總">{rooms.map(room=><option key={room} value={"room/"+room}>{room} 房</option>)}</optgroup></select></label>
      <label>設備<select value={active?.key||""} onChange={e=>{select(e.target.value);edit("")}}>
      <option value="">全部設備</option>{devices.map(d=><option value={d.key} key={d.key}>{name(d)} · {d.model||d.client} · {d.key.slice(0,8)}</option>)}</select></label>
      <label>台灣時間<select value={range} onChange={e=>setRange(+e.target.value)}><option value="1">今天</option><option value="7">近 7 天</option><option value="30">近 30 天</option></select></label>
    </div>
    <div className={css.metrics}>
      <article><small>目前在線</small><strong>{error?"—":online+" / "+shown.length}</strong></article>
      <article><small>接通次數</small><strong>{report.calls}</strong></article>
      <article><small>需求次數</small><strong>{report.questions}</strong></article>
      <article><small>最多需求</small><strong className={css.top}>{max?(ranked[1].n===max?ranked.filter(r=>r.n===max).length+" 類並列":ranked[0].title):"—"}</strong></article>
    </div>
    <section><div className={css.between}><h2>配對與設備</h2>{active&&<button onClick={()=>{select("");edit("")}}>查看全部</button>}</div>
      <small>最近 20 秒內有回報為在線。待機指語音介面狀態，無法確認麥克風收音。重新配對會產生新的設備編號。品牌依型號推定，可按「補登設備」更正。</small>
      {!shown.length&&<p>尚未收到這組裝置的回報。請確認裝置已完成配對，並開啟 NUBO 首頁。</p>}
      {shown.map(d=>{
        const r=aggregate(d.key);
        return <div key={d.key} className={css.entry}>
          <div className={css.device}>
            <div><b>{name(d)}</b> <span className={error||!d.online?css.dim:css.sync}>{error?"待確認":!d.online?"離線":phases[d.phase]||"在線"}</span>
            <small>#{d.key.slice(0,8)}　{tw(d.lastSeenAt)}</small></div>
            <div><b>{d.brand||"品牌待確認"} · {d.model||"型號待確認"}</b><small>{[d.os,d.client,d.manual?"手動補登":d.brand?"品牌依型號比對":"自動回報"].filter(Boolean).join(" · ")}</small></div>
            <div>{r.calls} 次接通<small>{r.questions} 次需求</small></div>
            <div className={css.flex}><button onClick={()=>{select(active?"":d.key);edit("");window.scrollTo(0,0)}}>{active?"取消篩選":"看需求"}</button>
            <button onClick={()=>edit(editing===d.key?"":d.key)}>補登設備</button></div>
          </div>
          {editing===d.key&&<EditDevice d={d} done={saved=>{edit("");if(saved)void refresh();}}/>}
        </div>})}
      {missing.length>0&&!active&&(scope==="hotel"||scope==="room")&&<p>已啟用、尚無回報的房號　{missing.join("、")}</p>}
    </section>
    <div className={css.columns}><section><h2>需求分布</h2>
      {!max&&<p>這段期間尚無需求紀錄。</p>}
      {ranked.map(r=><div key={r.title} className={css.row}><span>{r.title}</span><div><i style={{width:(report.questions?r.n/report.questions*100:0)+"%"}}/></div><b>{r.n}</b><small>{report.questions?Math.round(100*r.n/report.questions)+"%":"—"}</small></div>)}
    </section>
    <section><h2>每小時需求量</h2>
      <p>{high?"高峰 "+peaks.join("、")+" 時，每小時 "+high+" 次":"尚無足夠資料判斷高峰"}</p>
      <div className={css.bars}>{report.hourly.map((n,i)=><div key={i} title={hour(i)+" 時 "+n+" 次"}><small>{n||""}</small><i style={{height:(high?n/high*95:0)+2,opacity:n===high?1:.66}}/><small>{i%4===0||i===23?hour(i):"　"}</small></div>)}</div>
      <h2>每日統計</h2><div className={css.daily}><table><thead><tr><th>日期</th><th>接通</th><th>需求</th></tr></thead><tbody>{days.map(date=>{
        const rows=allDays.filter(d=>d.date===date&&(!active||active.key===d.key));
        const sum=totals(rows);
        return <tr key={date}><td>{date}</td><td>{rows.length?sum.calls:"—"}</td><td>{rows.length?sum.questions:"—"}</td></tr>})}</tbody></table></div>
    </section></div>
    <footer>從 1.93V 開始統計，保留近 30 個日曆日。接通包含自動迎賓。需求以裝置辨識到的發言為單位，每段取一個主要類別，排除常見問候及短時間重複。分類可能誤判，斷線可能漏計。統計不代表人數。<br/>裝置端分類，統計不保存對話原文或錄音。未配對的管理員連線歸入測試，已配對裝置依配對位置歸類。</footer>
  </div></main>;
}

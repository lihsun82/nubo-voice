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
  const revision=useRef("");
  const refresh=useCallback(async()=>{
    const seq=++generation.current;
    try{
      const res=await fetch(endpoint,{cache:"no-store",headers:revision.current?{"X-Nubo-Revision":revision.current}:{},signal:AbortSignal.timeout(6500)});
      if(res.status===401||res.status===403){setData(null);location.replace("/admin");return;}
      if(!res.ok)throw Error();
      const value:UsageSnapshot=await res.json();
      if(generation.current===seq){
        if(!value.health)throw Error();
        revision.current=value.health.revision;
        setData(prev=>prev && value.unchanged?{...value,days:prev.days,months:prev.months}:value);
        setError("");
      }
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
  const buckets=new Map<string,UsageSnapshot["days"]>();
  for(const d of allDays){
    if(!buckets.has(d.key))buckets.set(d.key,[]);
    buckets.get(d.key)!.push(d);
  }
  const aggregate=(key:string)=>totals(key?buckets.get(key)||[]:allDays);
  const devices=data.devices.filter(allowed).sort((a,b)=>Number(b.online)-Number(a.online)||name(a).localeCompare(name(b),"zh-Hant",{numeric:true})||a.key.localeCompare(b.key));
  const active=devices.find(d=>d.key===selected);
  const report=aggregate(active?.key||"");
  const selectedDays=active?buckets.get(active.key)||[]:allDays;
  const hasStats=selectedDays.length>0;
  const updated=selectedDays.reduce((at,d)=>Math.max(at,d.updated||0),0);
  const c=report.counts;
  const tagged=(c.deskFace||0)+(c.deskButton||0)+(c.roomVoice||0)+(c.roomButton||0);
  const checks=(c.lookup||0)+(c.failedLookup||0);
  const archive=scope==="hotel"&&!active?data.archive:undefined;
  const preview=totals(data.days.filter(d=>d.date>=start&&d.role==="admin"));
  const h=data.health;
  const twMs=(n:number)=>tw(new Date(n).toISOString());
  const high=Math.max(...report.hourly);
  const ranked=(Object.keys(topics) as Topic[]).map(k=>({title:topics[k],n:report.counts[k]||0})).sort((a,b)=>b.n-a.n);
  const max=ranked[0].n;
  const peaks=report.hourly.flatMap((n,h)=>n===high?[hour(h)]:[]);
  const paired=new Set(data.devices.map(d=>d.room));
  const missing=data.rooms.filter(r=>!paired.has(r));
  const shown=devices.filter(d=>!active||d.key===active.key);
  const online=shown.filter(d=>d.online).length;
  const days=Array.from({length:range},(_,i)=>taipeiTime(Date.parse(data.at)-i*86400000).date);
  return <main className={css.page} data-nubo-voice-settings="true"><div className={css.wrap}>
    <header><a href="/admin">‹ 管理後台</a><span className={error?css.warn:css.sync}>{error?"同步中斷":"● 每 3 秒更新"}　{tw(data.at)}</span></header>
    <div className={css.between}><h1>裝置與需求分析</h1><a href="/admin/usage/services">語音營運報表 ›</a></div>
    {error&&<p role="alert" className={css.warn}>{error}</p>}
    <div className={css.filters}>
      <label>來源<select value={scope} onChange={e=>{filter(e.target.value);select("");edit("")}}>
        <option value="hotel">櫃檯與客房</option><option value="desk">櫃檯</option><option value="room">客房</option><option value="admin">管理員測試</option>
        <optgroup label="依房號彙總">{rooms.map(room=><option key={room} value={"room/"+room}>{room} 房</option>)}</optgroup></select></label>
      <label>設備<select value={active?.key||""} onChange={e=>{select(e.target.value);edit("")}}>
      <option value="">全部設備</option>{devices.map(d=><option value={d.key} key={d.key}>{name(d)} · {d.model||d.client} · {d.key.slice(0,8)}</option>)}</select></label>
      <label>台灣時間<select value={range} onChange={e=>setRange(+e.target.value)}><option value="1">今天</option><option value="7">近 7 天</option><option value="30">近 30 天</option></select></label>
    </div>
    {scope==="hotel"&&!active&&(preview.calls||preview.questions)?<p className={css.preview}>另有管理員測試接通 {preview.calls} 次、需求 {preview.questions} 次。切換「來源」即可查看。</p>:null}
    <div className={css.metrics}>
      <article><small>目前在線</small><strong>{error?"—":online+" / "+shown.length}</strong></article>
      <article><small>接通次數</small><strong>{c.call??"—"}</strong></article>
      <article><small>需求次數</small><strong>{report.questions||c.heard?report.questions:"—"}</strong></article>
      <article><small>最多需求</small><strong className={css.top}>{max?(ranked[1].n===max?ranked.filter(r=>r.n===max).length+" 類並列":ranked[0].title):"—"}</strong></article>
    </div>
    <section>
      <div className={css.between}><h2>語音回報檢查</h2><small>{updated?"最近一筆 "+twMs(updated):hasStats?"已匯入舊版統計":"尚無事件"}</small></div>
      <div className={css.flow}>
        <div>Live 建立連線<b>{c.offer??"—"}</b></div>
        <div>裝置確認接通<b>{c.call??"—"}</b></div>
        <div>辨識到發話的通話<b>{c.heard??"—"}</b></div>
        <div>分類需求<b>{report.questions||c.heard?report.questions:"—"}</b></div>
      </div>
      {!hasStats?<p>尚未收到這個範圍的統計。請核對來源與裝置的最後回報時間。待機不計入通話。</p>
        :c.offer&&!c.call?<p className={css.warn}>服務端已建立連線，尚未收到裝置的接通確認。請檢查裝置連線與回報。</p>
        :!report.questions?<p>{c.heard?"已收到發話回報，尚無可分類需求。簡短問候會排除。":"尚未收到發話或需求回報。舊版沒有發話計數，自動迎賓也可能只有接通。"}</p>
        :<p>共 {new Set(selectedDays.filter(d=>d.hourly.some(Boolean)).map(d=>d.key)).size} 組配對或測試來源有需求，{ranked.filter(r=>r.n===max).map(r=>r.title).join("、")}佔比最高，各佔 {Math.round(max*100/report.questions)}%。</p>}
      {!!c.issue&&<p className={css.warn}>異常與客訴類 {c.issue} 次，建議核對現場處理紀錄。分類次數不等於成立的客訴件數。</p>}
      {!!c.failedOffer&&<p className={css.warn}>Live 建立連線異常 {c.failedOffer} 次，含部分中途取消。</p>}
      {!!checks&&<p className={c.failedLookup?css.warn:""}>查空房共 {checks} 次，成功 {c.lookup||0} 次，服務異常 {c.failedLookup||0} 次。{c.failedLookup?"請核對訂房系統，異常不能判斷為滿房。":""}</p>}
      <small className={css.hint}>橫線表示尚無回報。1.94V 於 {twMs(h.started)} 開始統計 Live 服務端、發話及查房結果。接通包含其他語音引擎，每通可有多次需求。</small>
    </section>
    {scope!=="admin"&&<section>
      <h2>接通來源與迎賓防重複</h2>
      <div className={css.flow}>
        <div>櫃檯自動迎賓<b>{c.deskFace??0}</b></div>
        <div>櫃檯按鍵<b>{c.deskButton??0}</b></div>
        <div>客房喚醒詞<b>{c.roomVoice??0}</b></div>
        <div>客房按鍵<b>{c.roomButton??0}</b></div>
      </div>
      <p>迎賓結束時未辨識到發話 {c.deskQuiet??0} 次，攔下重複迎賓 {c.deskBlocked??0} 次。</p>
      <small className={css.hint}>1.99V 起按裝置回報統計。另有 {Math.max(0,report.calls-tagged)} 次接通缺少來源。無發話不代表無人，按結束時間計。連續攔截每 15 秒最多記一次，不列入接通或需求。</small>
    </section>}
    {archive&&<section className={css.history}>
      <div className={css.between}><h2>歷史報表 · 全館所有入口</h2><a href="/admin/usage/services?period=archive">查看時段明細 ›</a></div>
      <small>{tw(archive.from)} 至 {tw(archive.to)}　台灣時間</small>
      <div className={css.flow}>
        <div>服務端連線成功<b>{archive.calls}</b></div>
        <div>中途取消<b>{archive.closed}</b></div>
        <div>空房查詢成功<b>{archive.lookups}</b></div>
        <div className={css.warn}>空房查詢失敗<b>{archive.lookupErrors}</b></div>
      </div>
      <p>店家與地點 {archive.places} 次、YouTube 選曲 {archive.music} 次、即時資訊 {archive.info} 次、天氣 {archive.weather} 次、訂單查詢 {archive.orders} 次、房務通知 {archive.service} 次。</p>
      <small className={css.hint}>固定時段的伺服器紀錄，含測試及重連。無法追溯配對，獨立列示，不隨日期篩選。一次提問可觸發多個請求。查房失敗代表服務異常。</small>
    </section>}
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
            <div>{r.calls||"—"} 次接通<small>{r.questions||r.counts.heard?r.questions:"—"} 次需求</small></div>
            <div className={css.flex}><button onClick={()=>{select(active?"":d.key);edit("");window.scrollTo(0,0)}}>{active?"取消篩選":"看需求"}</button>
            <button onClick={()=>edit(editing===d.key?"":d.key)}>補登設備</button></div>
          </div>
          {editing===d.key&&<EditDevice d={d} done={saved=>{edit("");if(saved)void refresh();}}/>}
        </div>})}
      {missing.length>0&&!active&&(scope==="hotel"||scope==="room")&&<p>已啟用、尚無回報的房號　{missing.join("、")}</p>}
    </section>
    <div className={css.columns}><section><h2>需求分布</h2>
      {!max&&<p>這段期間尚無需求紀錄。</p>}
      {!!max&&ranked.map(r=><div key={r.title} className={css.row}><span>{r.title}</span><div><i style={{width:(report.questions?r.n/report.questions*100:0)+"%"}}/></div><b>{r.n}</b><small>{report.questions?Math.round(100*r.n/report.questions)+"%":"—"}</small></div>)}
    </section>
    <section><h2>每小時需求量</h2>
      <p>{high?"高峰 "+peaks.join("、")+" 時，每小時 "+high+" 次":"尚無足夠資料判斷高峰"}</p>
      <div className={css.bars}>{report.hourly.map((n,i)=><div key={i} title={hour(i)+" 時 "+n+" 次"}><small>{n||""}</small><i style={{height:(high?n/high*95:0)+2,opacity:n===high?1:.66}}/><small>{i%4===0||i===23?hour(i):"　"}</small></div>)}</div>
      <h2>每日統計</h2><div className={css.daily}><table><thead><tr><th>日期</th><th>接通</th><th>需求</th></tr></thead><tbody>{days.map(date=>{
        const rows=allDays.filter(d=>d.date===date&&(!active||active.key===d.key));
        const sum=totals(rows);
        return <tr key={date}><td>{date}</td><td>{sum.calls||"—"}</td><td>{sum.questions||sum.counts.heard?sum.questions:"—"}</td></tr>})}</tbody></table></div>
    </section></div>
    {scope==="hotel"&&!active&&data.months.length>0&&<section>
      <h2>全館月趨勢</h2>
      <small>獨立顯示近 12 個月有回報的月份，排除管理員測試。開始統計當月與本月可能只涵蓋部分日期。</small>
      <div className={css.daily}><table><thead><tr><th>月份</th><th>接通</th><th>需求</th><th>主要需求</th></tr></thead>
        <tbody>{data.months.map(({month,counts})=>{
          const rank=(Object.keys(topics) as Topic[]).map(k=>({k,n:counts[k]||0})).sort((a,b)=>b.n-a.n);
          const total=rank.reduce((sum,r)=>sum+r.n,0);
          const top=rank.filter(r=>r.n===rank[0].n);
          return <tr key={month}><td>{month}</td><td>{counts.call||"—"}</td><td>{total||counts.heard?total:"—"}</td>
            <td>{!total?"—":top.length>1?top.length+" 類並列":topics[top[0].k]+" "+Math.round(100*top[0].n/total)+"%"}</td></tr>;
        })}</tbody>
      </table></div>
    </section>}
    <section className={css.storage}><h2>統計儲存空間</h2>
      <p>資料庫約 {h.usedMB} / {h.limitMB} MB　磁碟可用 {h.freeMB} MB</p>
      <small className={!h.protected||!h.backup||h.backup<taipeiTime(Date.parse(data.at)-86400000).date?css.warn:""}>{h.protected?h.backup?"最近一次每日加密備份　"+h.backup+" · 同一磁碟保留 7 天":"等待首次每日加密備份":"尚未設定每日統計備份"}</small>
      <progress aria-label="資料庫容量使用率" value={h.usedMB} max={h.limitMB}/>
      {(h.freeMB<80||h.usedMB>=h.limitMB*.75)&&<p className={css.warn}>可用空間偏低，請在擴充設備前增加容量或移轉資料庫。</p>}
    </section>
    <footer>從 1.93V 開始統計，分裝置統計保留近 30 個日曆日，全館月統計保留 12 個月。接通包含自動迎賓。需求以裝置辨識到的發言為單位，每段取一個主要類別，排除常見問候及短時間重複。分類可能誤判，斷線可能漏計。統計不代表人數。<br/>裝置端分類，統計不保存對話原文或錄音。未配對的管理員連線歸入測試，已配對裝置依配對位置歸類。</footer>
  </div></main>;
}

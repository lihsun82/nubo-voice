"use client";

import {useEffect,useState} from "react";
import {combine,localDate,localMidnight,dayMs,hourMs,services,outcomes,type ServiceSnapshot} from "@/lib/nubo-service-report";
import css from "./report.module.css";

const pad=(n:number)=>String(n).padStart(2,"0");
const md=(t:number)=>localDate(t).slice(5).replace("-","/");
const clock=(t:number)=>new Date(t+8*hourMs).toISOString().slice(11,19);
const numeric=(n:number)=>n.toLocaleString("zh-TW");
const count=(n:number)=>n?numeric(n):"—";
const stamp=(t:number)=>md(t)+" "+clock(t);
const percent=(n:number,total:number)=>total?(100*n/total).toFixed(1).replace(/\.0$/,"")+"%":"—";

function download(report:ReturnType<typeof combine>,from:number,to:number,coverage:string){
  const rows=[
    ["台灣時間起",localDate(from)+" "+clock(from)],["台灣時間迄",localDate(to)+" "+clock(to)],
    ["統計範圍","全館服務請求，含測試、重連及按鈕操作"],["資料涵蓋",coverage],
    [],["功能",...outcomes],
    ...services.map((name,k)=>[name,...report.stats[k]]),
    [],["小時（台灣時間）","語音連線成功"],
    ...report.hourly.map((n,h)=>[pad(h)+" 時",n]),
    [],["日期","服務請求數","語音連線成功","查房異常","查房成功與異常合計"],
    ...report.days.map(d=>[localDate(d.at),d.requests||"",d.requests?d.calls:"",d.checks?d.failed:"",d.checks||""]),
  ];
  const text=rows.map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob(["\ufeff",text],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=url;link.download="NUBO-"+localDate(from)+"-"+localDate(to-1)+".csv";
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}

export default function ServiceReport({archive,initial}:{archive:number;initial:string}){
  const [data,setData]=useState<ServiceSnapshot|null>(null);
  const [offline,setOffline]=useState(false);
  const [period,pick]=useState(initial);
  const [chosen,choose]=useState(0);
  const [selectedHour,selectHour]=useState(-1);
  useEffect(()=>{
    let disposed=false,loading=false,revision="";
    async function refresh(){
      if(document.hidden||loading||disposed)return;
      loading=true;
      try{
        const r=await fetch("/api/admin/usage/services",{cache:"no-store",headers:revision?{"X-Nubo-Revision":revision}:{},signal:AbortSignal.timeout(7000)});
        if(disposed)return;
        if(r.status===401||r.status===403){setData(null);location.replace("/admin");return;}
        if(!r.ok)throw Error();
        const value:ServiceSnapshot=await r.json();
        if(disposed)return;
        revision=value.revision;
        setData(last=>last&&value.unchanged?{...value,rows:last.rows}:value);
        setOffline(false);
      }catch{if(!disposed)setOffline(true);}
      finally{loading=false;}
    }
    void refresh();
    const id=setInterval(refresh,3000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{disposed=true;clearInterval(id);document.removeEventListener("visibilitychange",refresh);};
  },[]);
  if(!data)return <main className={css.page}><a href="/admin">‹ 管理後台</a><p role="status">{offline?"無法取得報表，正在重新連線。":"正在讀取語音營運報表…"}</p></main>;
  const today=localMidnight(data.now);
  const first=today-29*dayMs;
  const available=archive>=data.since&&archive>=first&&archive+dayMs<=data.now;
  const mode=(period==="archive"&&!available)||(period==="date"&&chosen<first)?"six":period;
  const from=mode==="archive"?archive:mode==="date"?chosen:mode==="today"?today:mode==="six"?today-6*dayMs:mode==="week"?today-6*dayMs:first;
  const to=mode==="six"?today:mode==="archive"?archive+dayMs:mode==="date"?Math.min(chosen+dayMs,data.now):data.now;
  const report=combine(data.rows,from,to);
  const {stats,days,hourly,checks,failed}=report;
  const peak=Math.max(...hourly);
  const peaks=hourly.flatMap((n,i)=>n===peak?[pad(i)]:[]);
  const max=Math.max(...days.map(d=>d.calls),1);
  const notes:string[]=[];
  if(from<data.since)notes.push("可用紀錄自 "+stamp(data.since)+" 起。");
  if(data.importedUntil&&data.importedUntil<data.started&&from<data.started&&to>data.importedUntil)
    notes.push(stamp(data.importedUntil)+" 至 "+stamp(data.started)+" 為切換期間，請求可能未列入。");
  const options=[["six","六日總覽"],["today","今天"],["week","近 7 天"],["month","近 30 天"]];
  if(available)options.push(["archive",md(archive)+" "+clock(archive).slice(0,5)+" 起 24 小時"]);
  function change(next:string,date=0){pick(next);choose(date);selectHour(-1);}
  const title=mode==="archive"?stamp(from)+" 至 "+stamp(to):mode==="today"||mode==="date"?localDate(from):localDate(from)+" 至 "+md(to-1);
  const lastSix=Array.from({length:6},(_,i)=>today-(6-i)*dayMs);
  return <main className={css.page} data-nubo-voice-settings="true"><div className={css.wrap}>
    <header><a href="/admin">‹ 管理後台</a><a href="/admin/usage">裝置與需求分析 ›</a></header>
    <div className={css.title}><div><small>AINUBO HOTEL　／　台中錦新館</small><h1>語音營運報表</h1></div>
      <div className={css.sync}><span className={offline?css.danger:""}>{offline?"同步中斷":"● 每 3 秒更新"}</span>　{stamp(data.now)}</div>
    </div>
    {offline&&<p role="alert" className={css.danger}>暫時無法同步，保留上次成功讀取的數據。</p>}
    <nav aria-label="統計期間">{options.map(([key,label])=><button key={key} aria-pressed={mode===key} onClick={()=>change(key)}>{label}</button>)}
      <label>單日<select aria-label="選定單日" value={mode==="date"?chosen:""} onChange={e=>change("date",+e.target.value)}>
        <option disabled value="">選日期</option>
        {Array.from({length:30},(_,i)=>today-i*dayMs).map(d=><option key={d} value={d}>{md(d)}</option>)}
      </select></label>
    </nav>
    <div className={css.dates}>{lastSix.map(day=><button key={day} onClick={()=>change("date",day)} aria-pressed={mode==="date"&&chosen===day}>{md(day)}</button>)}</div>
    <div className={css.row}><div><b>{title}</b><small>台灣時間 · 全館所有入口{mode==="six"?" · 不含今天":""}</small></div>
      <button className={css.export} disabled={!report.total} onClick={()=>download(report,from,to,notes.join("")||"所選時段")}>下載 CSV</button>
    </div>
    {notes.length>0&&<p className={css.note}>{notes.join(" ")}</p>}
    <div className={css.kpis}>
      <article><small>語音連線成功</small><strong>{count(stats[0][0])}</strong></article>
      <article><small>中途取消</small><strong>{count(stats[0][1])}</strong></article>
      <article><small>查房異常 / 總數</small><strong className={failed?css.danger:""}>{checks?numeric(failed)+" / "+numeric(checks):"—"}</strong></article>
    </div>
    {!!failed&&<aside><b>查房異常率 {percent(failed,checks)}</b>　共 {checks} 次查詢有 {failed} 次服務異常。請核對房務系統，查詢失敗無法判斷客滿。</aside>}
    {!report.total&&<aside>這段時間查無八項服務紀錄，無法據此判斷是否有人使用。請核對裝置狀態或切換日期。</aside>}
    <div className={css.columns}>
      <section><h2>各項服務請求</h2><table aria-label="各項服務請求"><thead><tr><th>功能</th>{outcomes.map(k=><th key={k}>{k}</th>)}</tr></thead>
        <tbody>{services.map((label,i)=><tr key={label} className={stats[i][2]?css.tint:""}>
          <th scope="row">{label}</th>{stats[i].map((n,k)=><td key={k} className={k===2&&n?css.danger:""}>{count(n)}</td>)}
        </tr>)}</tbody></table>
        <p>成功為 2xx，取消為 499 或傳輸中斷，異常為 5xx。其餘狀態歸入其他。橫線表示沒有該項紀錄。</p></section>
      <section><h2>每小時語音連線成功次數</h2>
        <div className={css.peak}>{peak?"高峰在 "+peaks.join("、")+" 時，"+(to-from>dayMs?"跨日合計 ":"")+peak+" 次":"尚無足夠紀錄判斷高峰"}</div>
        <div className={css.bars}>{hourly.map((v,h)=><button key={h} title={pad(h)+" 時 "+v+" 次"} aria-label={pad(h)+" 時 "+v+" 次"} aria-pressed={selectedHour===h}
          onClick={()=>selectHour(selectedHour===h?-1:h)}>
          <span>{v&&v<100?v:""}</span><i className={v===peak&&v?css.high:""} style={{height:(peak&&v?v/peak*130:2)+"px"}}/><span>{h%4===0||h===23?pad(h):"　"}</span>
        </button>)}</div>
        <p>{selectedHour<0?"點選長條查看該時段次數。":pad(selectedHour)+" 時至 "+pad(selectedHour+1)+" 時，連線成功 "+hourly[selectedHour]+" 次。"}</p>
        <p>這裡計算伺服器建立語音連線的次數，包含測試、自動迎賓與重連。一次提問也可能觸發多項服務，按鈕操作亦可能計入。</p>
        <p><a href="/admin/usage">查看裝置回報的接通來源、發話與迎賓攔截統計 ›</a></p>
      </section>
    </div>
    <section><h2>逐日核對</h2>
      <table className={css.days} aria-label="逐日核對"><thead><tr><th>日期</th><th>連線成功</th><th>次數</th><th>查房異常 / 總數</th></tr></thead>
      <tbody>{days.map(d=><tr key={d.at}><td><button onClick={()=>change("date",d.at)}>{md(d.at)}</button></td>
        <td><div><i style={{width:d.calls/max*100+"%"}}/></div></td><td>{count(d.calls)}</td>
        <td className={d.failed?css.danger:""}>{d.checks?d.failed+" / "+d.checks:"—"}</td></tr>)}</tbody></table>
      <p>點選日期可看當天明細。查房總數只計成功與服務異常。{mode==="archive"?"跨日報表只加總選定的 24 小時，切換單日則顯示整天。":""}</p>
    </section>
    <footer>保留近 30 個日曆日的全館統計。歷史資料來自伺服器請求紀錄，{stamp(data.started)} 起由應用程式統計。只彙總功能、時段與結果，不包含語音內容、房號或個人識別資料。</footer>
  </div></main>;
}

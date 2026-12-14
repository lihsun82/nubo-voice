"use client";
import {useEffect, useRef, useState} from "react";
import {healthLabels, sensitivityLabels, type PilotReport, type PilotSettings} from "@/lib/nubo-wake-pilot";
import styles from "./Wake201.module.css";

type Snapshot={connections:{date:string;voice:number;button:number}|null;settings:PilotSettings; devices:PilotReport[]; phrase:string; here:boolean; blocked:string};
const url="/api/admin/wake-201";
const hints=[
  "最保守，適合經常誤喚醒時排查。",
  "若電視對白容易觸發，可先試這一段。",
  "建議從這一段開始，先近距離測試，再走到床邊。",
  "輕聲或從床邊呼叫容易漏接時，可調高一段。",
  "最靈敏，請留意電視或相似發音造成誤喚醒。",
];
const same=(a:PilotSettings,b:PilotSettings)=>a.enabled===b.enabled && a.level===b.level;

function StandbyMeter({device:d}:{device:PilotReport}) {
  if(d.peak===undefined || (d.state!=="ready" && d.state!=="silent")) return null;
  const percent=(db:number)=>Math.max(0,Math.min(100,(db+90)*100/90));
  const db=(v:number)=>v<=-90?"≤ −90":String(v).replace("-","−");
  return <div className={styles.signal} data-wake-meter>
    <div><span>待命收音</span><b>{db(d.peak)} dBFS</b></div>
    <div className={styles.track} role="meter" aria-label="待命收音強度" aria-valuemin={-90}
      aria-valuemax={0} aria-valuenow={d.peak}>
      <div style={{width:percent(d.peak)+"%"}}/>
      {d.floor!==undefined && <i style={{left:percent(d.floor)+"%"}}/>}
    </div>
    <small>{d.floor!==undefined ? "背景估計 "+db(d.floor)+" dBFS" : "正在估算背景聲"}</small>
  </div>;
}

export default function Wake201() {
  const [live,setLive]=useState<Snapshot>();
  const [draft,setDraft]=useState<PilotSettings>();
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [stale,setStale]=useState(false);
  const panel=useRef<HTMLElement>(null);
  const refresh=useRef(()=>{});
  const seq=useRef(0);
  const editing=useRef(false);
  const saving=useRef(false);
  useEffect(()=>{
    let active=true, reading=false;
    async function read() {
      if (document.hidden || saving.current || reading) return;
      reading=true;
      const n=++seq.current;
      try {
        const r=await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(5000)});
        if(!r.ok) throw Error();
        const data:Snapshot=await r.json();
        if(!active || n!==seq.current) return;
        setLive(data);
        if(!editing.current) setDraft(data.settings);
        setStale(false);
      } catch { if(active && n===seq.current) setStale(true); }
      finally { reading=false; }
    }
    refresh.current=read;
    void read();
    const timer=window.setInterval(()=>{
      const bounds=panel.current?.getBoundingClientRect();
      if (!bounds || (bounds.bottom>0 && bounds.top<window.innerHeight)) void read();
    },2000);
    document.addEventListener("visibilitychange",read);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",read);refresh.current=()=>{};};
  },[]);
  async function save(value:PilotSettings) {
    if(saving.current) return;
    ++seq.current;
    saving.current=true;
    setBusy(true);
    setNotice("");
    try {
      const r=await fetch(url,{method:"PUT",headers:{"Content-Type":"application/json","x-nubo-admin-action":"1"},
        body:JSON.stringify(value),signal:AbortSignal.timeout(8000)});
      if(!r.ok) throw Error();
      const data=await r.json();
      editing.current=false;
      setDraft(data.settings);
      setLive(before=>before && {...before,settings:data.settings,devices:[]});
      setNotice(value.enabled ? "已儲存，請以裝置回報確認是否套用。" : "已儲存，201 房將切回原版。");
    } catch { setNotice("尚未確認儲存成功，請檢查連線或登入狀態後重試。"); }
    finally { saving.current=false; setBusy(false);refresh.current(); }
  }
  if(!live || !draft) return <div className={styles.panel} role="status">{stale ? "暫時無法讀取 201 房設定，將自動重試。" : "正在讀取 201 房設定…"}</div>;
  const current=live.settings;
  const phrase=live.phrase.replace(/\s*nubo/ig," NUBO").trim().replace(/^ok /i,"OK ");
  const dirty=!same(draft,current);
  return <section ref={panel} className={styles.panel} data-pilot-panel aria-label="201 房喚醒測試">
    <header><strong>NUBO Wake Engine 2.1</strong><span>僅 201 房</span></header>
    <div className={styles.info}>
      <div>已儲存　<b>{current.enabled ? "2.1 · "+sensitivityLabels[current.level-1] : "原版"}</b></div>
      <div>喚醒詞　<b>{phrase}</b></div>
      <div data-pilot-status>{stale ? "暫時無法確認連線" : live.blocked ||
        (!current.enabled ? "原版使用全館設定" : !live.devices.length ? "等候 201 房裝置回報" :
         live.devices.map((d,i)=><div key={i}>
          <div>{live.devices.length>1 ? "裝置 "+(i+1)+" · " : ""}
            {!d.engine ? "2.0 · 等待更新" : d.level!==current.level ? "靈敏度同步中" :
             d.engine+" · "+healthLabels[d.state]+" · "+sensitivityLabels[d.level-1]}</div>
          {d.level===current.level && <StandbyMeter device={d}/>}
         </div>))}</div>
    </div>
    {current.enabled && <small>收音條越長，聲音越大。白線為背景估計值，約每 2 秒更新。待命音訊留在裝置上。</small>}
    <div className={styles.stats} data-pilot-counts>
      <strong>今日接通</strong><span>201 房 · 台灣時間</span>
      {live.connections && !stale ? <>
        <div>語音喚醒<b data-voice-count>{live.connections.voice}</b></div>
        <div>手動按鍵<b data-button-count>{live.connections.button}</b></div>
      </> : <small>暫時無法讀取統計</small>}
    </div>
    <small>僅計入 2.1 啟用期間成功接通的通話。未接通的喊話不會列入。</small>
    {!live.here && <small>請在顯示「201 房」的 X1 或已配對網頁試喊。櫃檯首頁不會回應客房喚醒詞。</small>}
    <strong id="wake-level-label">喚醒靈敏度</strong>
    <div className={styles.levels} role="group" aria-labelledby="wake-level-label">
      {sensitivityLabels.map((label,i)=><button key={i} type="button" aria-pressed={draft.level===i+1}
        disabled={busy} onClick={()=>{
          const next={level:i+1,enabled:true};
          editing.current=!same(next,current);setDraft(next);setNotice("");
        }}>{label}</button>)}
    </div>
    <small>{hints[draft.level-1]}</small>
    <button type="button" className={styles.apply} disabled={busy || (!dirty && current.enabled)}
      onClick={()=>save({level:draft.level,enabled:true})}>{busy ? "儲存中…" : current.enabled ? "儲存 201 房靈敏度" : "啟用 201 房 2.1"}</button>
    {current.enabled && <button type="button" className={styles.revert} disabled={busy}
      onClick={()=>save({...current,enabled:false})}>201 房切回原版</button>}
    {notice && <small role="status">{notice}</small>}
    <small>僅在前景本機辨識。調整後會重新準備待命，通話中則於掛斷後生效。下方開關與喚醒詞適用全館。</small>
  </section>;
}

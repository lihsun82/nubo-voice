"use client";
import {useEffect, useRef, useState} from "react";
import {healthLabels, sensitivityLabels, type PilotReport, type PilotSettings} from "@/lib/nubo-wake-pilot";
import styles from "./Wake201.module.css";

type Snapshot={settings:PilotSettings; devices:PilotReport[]; phrase:string; here:boolean; blocked:string};
const url="/api/admin/wake-201";
const hints=[
  "最保守，適合經常誤喚醒時排查。",
  "若電視對白容易觸發，可先試這一段。",
  "建議從這一段開始，先近距離測試，再走到床邊。",
  "輕聲或從床邊呼叫容易漏接時，可調高一段。",
  "最靈敏，請留意電視或相似發音造成誤喚醒。",
];
const same=(a:PilotSettings,b:PilotSettings)=>a.enabled===b.enabled && a.level===b.level;

export default function Wake201() {
  const [live,setLive]=useState<Snapshot>();
  const [draft,setDraft]=useState<PilotSettings>();
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [stale,setStale]=useState(false);
  const refresh=useRef(()=>{});
  const seq=useRef(0);
  const editing=useRef(false);
  const saving=useRef(false);
  useEffect(()=>{
    let active=true;
    async function read() {
      if (document.hidden || saving.current) return;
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
    }
    refresh.current=read;
    void read();
    const timer=window.setInterval(read,6000);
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
  const phrase=live.phrase.replace(/\s*nubo/ig," NUBO").trim();
  const dirty=!same(draft,current);
  return <section className={styles.panel} data-pilot-panel aria-label="201 房喚醒測試">
    <header><strong>NUBO Wake Engine 2.0</strong><span>僅 201 房</span></header>
    <div className={styles.info}>
      <div>已儲存　<b>{current.enabled ? "2.0 · "+sensitivityLabels[current.level-1] : "原版"}</b></div>
      <div>喚醒詞　<b>{phrase}</b></div>
      <div data-pilot-status role="status">{stale ? "暫時無法確認連線" : live.blocked ||
        (!current.enabled ? "原版使用全館設定" : !live.devices.length ? "等候 201 房裝置回報" :
         live.devices.map((d,i)=><div key={i}>{live.devices.length>1 ? "裝置 "+(i+1)+" · " : ""}
          {d.level===current.level ? healthLabels[d.state] : "靈敏度同步中"} · {sensitivityLabels[d.level-1]}</div>))}</div>
    </div>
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
      onClick={()=>save({level:draft.level,enabled:true})}>{busy ? "儲存中…" : current.enabled ? "儲存 201 房靈敏度" : "啟用 201 房 2.0"}</button>
    {current.enabled && <button type="button" className={styles.revert} disabled={busy}
      onClick={()=>save({...current,enabled:false})}>201 房切回原版</button>}
    {notice && <small role="status">{notice}</small>}
    <small>僅在前景本機辨識。調整後會重新準備待命，通話中則於掛斷後生效。下方開關與喚醒詞適用全館。</small>
  </section>;
}

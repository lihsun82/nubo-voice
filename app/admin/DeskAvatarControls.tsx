"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { deskAvatarDefaults, isDeskAvatarSettings, type DeskAvatarSettings } from "@/lib/nubo-desk-avatar";

const url = "/api/admin/desk-avatar";
const surfaces = [["display","櫃檯與管理員預覽"],["roomDisplay","已配對客房"]] as const;
const modes = [["v5","V5 動態人形"],["orb","科技球體"]] as const;
const sliders = [
  ["mouthSpeed","嘴型開合速度",100,"較慢","原速"],
  ["mouthAmount","張嘴幅度",120,"小","大"],
] as const;
const switches = [
  ["laptop","查詢時坐下使用筆電"],
  ["gestures","迎賓與解說時搭配手勢"],
] as const;

export default function DeskAvatarControls({buttonStyle}:{buttonStyle: CSSProperties}) {
  const [settings,setSettings] = useState<DeskAvatarSettings>(deskAvatarDefaults);
  const [status,setStatus] = useState<"loading"|"error"|"ready"|"saving">("loading");
  const [message,setMessage] = useState("讀取中…");
  const disabled = status !== "ready";
  useEffect(() => {
    if (status !== "loading") return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(5000)});
        const saved = await response.json();
        if (!response.ok || !isDeskAvatarSettings(saved)) throw Error();
        if (active) { setSettings(saved); setStatus("ready"); setMessage(""); }
      } catch {
        if (active) { setStatus("error"); setMessage("無法讀取設定，請再試一次。"); }
      }
    })();
    return () => { active = false; };
  },[status]);

  function edit(next:DeskAvatarSettings) {
    setSettings(next);
    setMessage("尚未儲存");
  }

  async function save() {
    if (disabled) return;
    setStatus("saving");
    setMessage("儲存中…");
    try {
      const response = await fetch(url,{
        method:"PUT",cache:"no-store",signal:AbortSignal.timeout(6000),
        headers:{"Content-Type":"application/json","x-nubo-admin-action":"1"},
        body:JSON.stringify(settings),
      });
      const saved = await response.json();
      if (!response.ok || !isDeskAvatarSettings(saved)) throw Error();
      setSettings(saved);
      setStatus("ready");
      setMessage("已儲存，連線中的裝置會自動套用。");
    } catch {
      setMessage("未能確認儲存結果，請重新讀取。");
      setStatus("error");
    }
  }
  return <>
    <h3 style={{margin:0}}>NUBO 顯示模式</h3>
    <p style={{margin:0,color:"#c6d7ec",lineHeight:1.65}}>
      預設顯示 V5 動態人形。切換畫面會保留語音與迎賓設定，客房不會啟動鏡頭。
    </p>
    {surfaces.map(([key,title])=>
      <fieldset key={key} disabled={disabled} style={{border:0,padding:0,margin:0,minWidth:0}}>
        <legend style={{padding:0,marginBottom:8,fontWeight:600}}>{title}</legend>
        <div style={{display:"grid",gap:8,gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,134px),1fr))"}}>
          {modes.map(([value,label])=>{
            const selected = status !== "loading" && status !== "error" && (settings[key] ?? "v5") === value;
            return <label key={value} style={{display:"flex",alignItems:"center",gap:7,padding:"12px 8px",
              background:selected?"#154448":"#101d30",color:selected?"#c0fff1":"#cfdaec",borderRadius:12,
              border:selected?"1px solid #71cabb":"1px solid #354d6c",cursor:disabled?"default":"pointer"}}>
              <input type="radio" name={key} value={value} checked={selected} disabled={disabled}
                style={{margin:0,width:17,height:17,accentColor:"#75d4c9"}}
                onChange={()=>edit({...settings,[key]:value})} />
              <span style={{fontSize:15,fontWeight:selected?700:400}}>{label}</span>
            </label>;
          })}
        </div>
      </fieldset>)}
    <h4 style={{margin:"6px 0 0"}}>V5 人形動作（櫃檯與客房共用）</h4>
    <div style={{display:"grid",gap:18,gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,240px),1fr))"}}>
      {sliders.map(([key,label,max,minLabel,maxLabel])=>
        <label key={key} style={{display:"grid",gap:6}}>
          <span style={{display:"flex",justifyContent:"space-between"}}>{label}
            <strong style={{color:"#a7f3e8"}}>{status==="loading" || status==="error" ? "—" : settings[key]+"%"}</strong>
          </span>
          <input aria-label={label} type="range" min="60" max={max} step="5" disabled={disabled}
            style={{width:"100%",margin:0,height:28,accentColor:"#75d4c9"}}
            value={settings[key]} onChange={e=>edit({...settings,[key]:Number(e.target.value)})} />
          <small style={{display:"flex",justifyContent:"space-between",color:"#b7c9e3"}}>
            <span>{minLabel} 60%</span><span>預設 {deskAvatarDefaults[key]}%</span><span>{maxLabel} {max}%</span>
          </small>
        </label>)}
    </div>
    <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
      {switches.map(([key,label])=>
        <label key={key} style={{display:"flex",gap:8,alignItems:"center",minHeight:40,cursor:"pointer"}}>
          <input type="checkbox" checked={settings[key]} disabled={disabled}
            style={{width:20,height:20,accentColor:"#75d4c9"}}
            onChange={e=>edit({...settings,[key]:e.target.checked})} />{label}
        </label>)}
    </div>
    <small style={{color:"#b7c9e3"}}>每次查詢坐下操作筆電 4 秒，提早查到就邊打字邊回答。旅客插話或掛斷時會提前結束動作。</small>
    <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
      <button type="button" disabled={disabled} onClick={save}
        style={{...buttonStyle,background:"#216358",borderColor:"#71cabb"}}>儲存顯示設定</button>
      <button type="button" disabled={disabled} onClick={()=>edit(deskAvatarDefaults)}
        style={{...buttonStyle,background:"transparent"}}>還原預設值</button>
      {status==="error" && <button type="button" style={buttonStyle} onClick={()=>setStatus("loading")}>重新讀取</button>}
      <span role="status" style={{color:status==="error"?"#ffbda9":"#a7f3e8"}}>{message}</span>
    </div>
  </>;
}

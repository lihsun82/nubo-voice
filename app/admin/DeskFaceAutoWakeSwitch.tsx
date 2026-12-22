"use client";
import { useEffect, useRef, useState } from "react";

import { isDeskMicMode, type DeskMicMode } from "@/lib/nubo-desk-speech";
import { isVisionSettings, type VisionSettings } from "@/lib/nubo-vision-settings";
import { DeskVisionStatus, PAIRING_EVENT, type DeskState } from "./DeskVisionStatus";
import Preview from "./vision/Preview";
const url = "/api/desk-face/auto-wake";

export default function DeskFaceAutoWakeSwitch() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("正在讀取自動迎賓開關…");
  const [pairing,setPairing]=useState<DeskState>("checking");
  const pairedDesk=pairing==="desk" && enabled!==null;
  const [vision,setVision]=useState<VisionSettings|null>(null);
  const [mic,setMic] = useState<DeskMicMode|null>(null);
  const [seconds, setSeconds] = useState(6);
  const serial = useRef(0);
  const writing = useRef(false);

  const queuedPairing = useRef(false);
  async function refresh() {
    if (writing.current) return;
    const token = ++serial.current;
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      const data = await response.json();
      if (token !== serial.current) return;
      if (!response.ok || typeof data.enabled !== "boolean" || typeof data.pairedDesk !== "boolean") throw new Error();
      if (!isDeskMicMode(data.micMode)||!isVisionSettings(data.vision)) throw new Error();
      setVision(data.vision);
      setMic(data.micMode);
      setPairing(data.pairedDesk === true ? "desk" : response.headers.get("X-Nubo-Room-Device")==="1" ? "room" : "unpaired");
      setSeconds(data.absenceSeconds ?? 6);
      setEnabled(data.enabled);
      setMessage(data.enabled
        ? "已開啟。已授權的櫃檯裝置會在首頁待命，旅客無法從首頁調整開關。"
        : "預設關閉。原有點我說話及手動臉部偵測測試不受影響。");
    } catch {
      if (token === serial.current) { setPairing("unknown"); setEnabled(null); setMessage("無法確認自動迎賓設定，請重新讀取。"); }
    }
  }

  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    const paired = () => {
      setPairing("checking");
      if(writing.current){queuedPairing.current=true;return;}
      void refresh();
    };
    window.addEventListener(PAIRING_EVENT,paired);
    return () => {
      serial.current++;
      window.removeEventListener("focus",refresh);
      window.removeEventListener(PAIRING_EVENT,paired);
    };
  }, []);

  async function change(delay?: number, mode?:DeskMicMode, update?:VisionSettings) {
    if (enabled === null || writing.current) return;
    writing.current = true;
    serial.current++;
    setSaving(true);
    try {
      const response = await fetch(url, {
        method: "PUT",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(update ? {vision:update} : mode ? {micMode:mode} : delay === undefined ? { enabled: !enabled } : { absenceSeconds: delay }),
        signal: AbortSignal.timeout(6000),
      });
      const data = await response.json();
      if (!response.ok || typeof data.enabled !== "boolean") throw new Error();
      setSeconds(data.absenceSeconds ?? 6);
      setEnabled(data.enabled);
      if(update){
        if(!isVisionSettings(data.vision))throw new Error();
        setVision(data.vision);
      }
      if (mode) {
        if (data.micMode!==mode) throw new Error();
        setMic(mode);
      }
      setMessage(mode || update ? "收音模式已儲存。櫃檯約 5 秒內同步，從下一通電話生效。" : delay !== undefined ? "已儲存，櫃檯將在下次同步時套用。" : data.enabled
        ? "已開啟，已授權的櫃檯首頁會在閒置時自動套用。"
        : "已關閉。目前運作中的自動迎賓鏡頭會收到通知並停止。");
      if (typeof BroadcastChannel === "function") {
        const channel = new BroadcastChannel("nubo-desk-face-auto-wake");
        channel.postMessage({ enabled: data.enabled });
        channel.close();
      }
    } catch {
      setEnabled(null);
      setPairing("unknown");
      setMessage("無法確認儲存結果，請重新讀取狀態。");
    } finally {
      writing.current = false;
      setSaving(false);
      if(queuedPairing.current){queuedPairing.current=false;void refresh();}
    }
  }

  async function enterDesk() {
    if (writing.current || !pairedDesk) return;
    writing.current = true;
    serial.current++;
    setSaving(true);
    try {
      if (enabled) {
        setMessage("請允許這台裝置使用相機和麥克風，並選擇持續允許。");
        const stream = await navigator.mediaDevices.getUserMedia({audio:true,video:{facingMode:"user"}});
        stream.getTracks().forEach(track => track.stop());
        const grants = await Promise.all(["camera","microphone"].map(name =>
          navigator.permissions.query({name:name as PermissionName})));
        if (grants.some(g => g.state !== "granted")) throw new Error();
      }
      setMessage("正在登出管理後台…");
      const res = await fetch("/api/admin/session",{method:"DELETE",headers:{"x-nubo-admin-action":"1"}});
      if (!res.ok || (await res.json()).authenticated !== false) {
        setMessage("登出失敗，請先手動登出再交給旅客。"); return;
      }
      window.location.replace("/");
    } catch {
      setMessage("尚未完成。請用最新版 Chrome 確認相機、麥克風權限與網路，再試一次。離開前請確認已登出。");
    } finally { writing.current=false; setSaving(false); }
  }

  return <>
    <h3 style={{ margin: 0 }}>AinuboX1 Face Wake 智慧迎賓</h3>
    <div style={{padding:16,background:"#0e1a30",borderRadius:12,display:"grid",gap:12}}>
      <DeskVisionStatus state={pairing} refresh={refresh} disabled={saving}/>
      {pairedDesk && vision && <Preview settings={vision} seconds={seconds}/>}
    </div>
    <p style={{ margin: 0 }}>獨立於原有 AinuboX1 臉部偵測測試。僅限已配對的櫃檯平板，請先開啟共用語音核心 AinuboX1 Voice 1.2。鏡頭畫面在裝置本機分析，不錄影、不上傳、不辨識旅客身分。待命期間麥克風音軌立即停止，偵測到旅客後才啟動AinuboX1 Voice 1.2。</p>
    <button type="button" role="switch" aria-label="AinuboX1 Face Wake 智慧迎賓"
      aria-checked={enabled === true} disabled={saving || enabled === null} onClick={() => void change()}
      style={{ width: "fit-content", minHeight: 44, padding: "8px 18px", borderRadius: 24,
        border: "1px solid #8daac3", color: "#fff", background: enabled ? "#286653" : "#32496e", cursor: "pointer" }}>
      {saving ? "儲存中…" : enabled === null ? "狀態待確認" : enabled ? "迎賓權限已開啟 · 點選關閉" : "迎賓權限已關閉 · 點選開啟"}
    </button>
    <div style={{padding:16,background:"#0e1a30",borderRadius:12,display:"grid",gap:10}}>
      {vision && enabled!==null && <>
        <label style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",justifyContent:"space-between"}}>
          <strong style={{color:"#92f5dc",fontSize:18}}>AinuboX1 Vision 2.0 · 嘴型追蹤模型</strong>
          <button type="button" role="switch" aria-checked={vision.enabled} aria-label="AinuboX1 Vision 2.0 · 嘴型追蹤模型"
            disabled={saving} onClick={()=>void change(undefined,undefined,{...vision,enabled:!vision.enabled})}
            style={{borderRadius:22,padding:"9px 16px",minHeight:44,border:"1px solid #51808e",background:vision.enabled?"#185a50":"#243956",color:"#fff",cursor:"pointer"}}>
            {vision.enabled?"已開啟 · 點選關閉":"已關閉 · 點選開啟"}</button>
        </label>
        {vision.enabled && <>
          <div style={{display:"flex",gap:14,alignItems:"center",justifyContent:"space-between",flexWrap:"wrap"}}>
            <label>收音靈敏度　
              <select aria-label="收音靈敏度" style={{padding:10,fontSize:16,borderRadius:10,background:"#142d45",color:"white"}} value={vision.sensitivity} disabled={saving}
                onChange={e=>void change(undefined,undefined,{...vision,sensitivity:e.target.value as VisionSettings["sensitivity"]})}>
                <option value="soft">高 · 輕聲</option><option value="normal">標準</option><option value="noisy">低 · 嘈雜</option>
              </select>
            </label>
            <label style={{display:"flex",gap:10,alignItems:"center",minHeight:44}}>旁人聲音抑制
              <input type="checkbox" role="switch" style={{accentColor:"#7be3cb",width:22,height:22}} checked={vision.suppress} disabled={saving}
                onChange={e=>void change(undefined,undefined,{...vision,suppress:e.target.checked})}/>
            </label>
          </div>
          <small>比對主講者嘴型與聲音。兩人同時開口可能暫停收音，戴口罩時可按住說話。關閉嘴型追蹤模型即恢復原來的收音模式。</small>
        </>}
        <small>{enabled?"僅套用至已配對的 AinuboX1 Voice 櫃檯，約 5 秒內同步，從下一通生效。":"智慧迎賓已關閉，設定會先保留，櫃檯不會自動啟動鏡頭。"}</small>
      </>}
      <label style={{display:"flex",flexWrap:"wrap",gap:12,alignItems:"center"}}>
        <strong>{vision?.enabled?"關閉嘴型追蹤模型後的收音模式":"櫃檯收音模式"}</strong>
        <select aria-label="櫃檯收音模式" value={mic??""} disabled={saving||enabled===null||!mic||vision?.enabled}
          style={{background:"#142d45",color:"white",borderRadius:10,padding:10,fontSize:16}}
          onChange={e=>{if(isDeskMicMode(e.target.value)) void change(undefined,e.target.value);}}>
          {!mic && <option value="">讀取中…</option>}
          <option value="normal">一般</option>
          <option value="smart">智慧</option>
          <option value="strict">嚴格</option>
        </select>
      </label>
      {!vision?.enabled && <span style={{color:"#a7f3e8",lineHeight:1.6}}>
        {mic==="normal" ? "沿用原本收音，通話期間不依嘴型過濾。"
          : mic==="smart" ? "主講者的嘴型與音量同步時才傳送語音。戴口罩時可面向鏡頭按住說話。"
          : mic==="strict" ? "需連續嘴動才傳送。其他人也在動嘴時會暫停，沒有手動收音按鍵。"
          : "正在讀取設定…"}
      </span>}
      <small style={{lineHeight:1.65}}>只套用於已開啟智慧迎賓的 AinuboX1 Voice 櫃檯，從下一通生效。智慧與嚴格模式在平板本機分析嘴型，音訊暫存約 0.24 秒。多人同時說話仍可能混音，口罩、側臉或光線不足可能漏收。</small>
    </div>
    <label style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
      離開鏡頭後自動掛斷
      <select value={seconds} disabled={saving || enabled === null}
        style={{background:"#142d45",color:"white",borderRadius:10,padding:10}}
        onChange={e => void change(Number(e.target.value))}>
        {Array.from({length:13},(_,i)=>i+3).map(n=>
          <option key={n} value={n}>{n} 秒{n===6 ? "（預設）" : ""}</option>)}
      </select>
    </label>
    <small>一般模式在畫面無人時倒數。嘴型追蹤模型、智慧和嚴格模式在主講者離開時倒數，旁人不會接手通話。主講者回到原位會取消倒數。鏡頭異常或關閉迎賓會結束通話。</small>
    <span role="status">{message}</span>
    {enabled === null && <button type="button" onClick={refresh}>重新讀取</button>}
    {pairedDesk && (
      <button type="button" disabled={saving} onClick={enterDesk}
          style={{padding:12,borderRadius:12,cursor:"pointer"}}>
          {enabled ? "確認相機與麥克風權限，登出並開啟櫃檯" : "登出並開啟櫃檯"}
        </button>
    )}
  </>;
}

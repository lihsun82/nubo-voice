"use client";
import { useEffect, useRef, useState } from "react";

const url = "/api/desk-face/auto-wake";

export default function DeskFaceAutoWakeSwitch() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("正在讀取自動迎賓開關…");
  const [pairedDesk, setPairedDesk] = useState(false);
  const [seconds, setSeconds] = useState(6);
  const serial = useRef(0);
  const writing = useRef(false);

  async function refresh() {
    if (writing.current) return;
    const token = ++serial.current;
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      const data = await response.json();
      if (token !== serial.current) return;
      if (!response.ok || typeof data.enabled !== "boolean") throw new Error();
      setPairedDesk(data.pairedDesk === true);
      setSeconds(data.absenceSeconds ?? 6);
      setEnabled(data.enabled);
      setMessage(data.enabled
        ? "已開啟。已授權的櫃檯裝置會在首頁待命，旅客無法從首頁調整開關。"
        : "預設關閉。原有點我說話及手動臉部偵測測試不受影響。");
    } catch {
      if (token === serial.current) { setEnabled(null); setMessage("無法確認自動迎賓設定，請重新讀取。"); }
    }
  }

  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { serial.current++; window.removeEventListener("focus", refresh); };
  }, []);

  async function change(delay?: number) {
    if (enabled === null || writing.current) return;
    writing.current = true;
    serial.current++;
    setSaving(true);
    try {
      const response = await fetch(url, {
        method: "PUT",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(delay === undefined ? { enabled: !enabled } : { absenceSeconds: delay }),
        signal: AbortSignal.timeout(6000),
      });
      const data = await response.json();
      if (!response.ok || typeof data.enabled !== "boolean") throw new Error();
      setSeconds(data.absenceSeconds ?? 6);
      setEnabled(data.enabled);
      setMessage(delay !== undefined ? "已儲存，櫃檯將在下次同步時套用。" : data.enabled
        ? "已開啟，已授權的櫃檯首頁會在閒置時自動套用。"
        : "已關閉；目前運作中的自動迎賓鏡頭會收到通知並停止。");
      if (typeof BroadcastChannel === "function") {
        const channel = new BroadcastChannel("nubo-desk-face-auto-wake");
        channel.postMessage({ enabled: data.enabled });
        channel.close();
      }
    } catch {
      setEnabled(null);
      setMessage("無法確認儲存結果，請重新讀取狀態。");
    } finally {
      writing.current = false;
      setSaving(false);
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
    <h3 style={{ margin: 0 }}>NUBO Face Wake 智慧迎賓</h3>
    <p style={{ margin: 0 }}>獨立於原有 Google 臉部偵測測試。僅限已配對的櫃檯平板，請先開啟共用 Live 語音。鏡頭畫面在裝置本機分析，不錄影、不上傳、不辨識旅客身分。待命期間麥克風音軌立即停止，偵測到旅客後才啟動原有 NUBO Live 語音。</p>
    <button type="button" role="switch" aria-label="NUBO Face Wake 智慧迎賓"
      aria-checked={enabled === true} disabled={saving || enabled === null} onClick={() => void change()}
      style={{ width: "fit-content", minHeight: 44, padding: "8px 18px", borderRadius: 24,
        border: "1px solid #8daac3", color: "#fff", background: enabled ? "#286653" : "#32496e", cursor: "pointer" }}>
      {saving ? "儲存中…" : enabled === null ? "狀態待確認" : enabled ? "迎賓權限已開啟 · 點選關閉" : "迎賓權限已關閉 · 點選開啟"}
    </button>
    <label style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
      未偵測到人臉時自動掛斷
      <select value={seconds} disabled={saving || enabled === null}
        style={{background:"#142d45",color:"white",borderRadius:10,padding:10}}
        onChange={e => void change(Number(e.target.value))}>
        {Array.from({length:13},(_,i)=>i+3).map(n=>
          <option key={n} value={n}>{n} 秒{n===6 ? "（預設）" : ""}</option>)}
      </select>
    </label>
    <small>僅在櫃檯智慧迎賓開啟時生效。旅客回到鏡頭前會取消倒數，背景聲音不會延長通話。鏡頭異常或關閉迎賓會結束通話。</small>
    <span role="status">{message}</span>
    {enabled === null && <button type="button" onClick={refresh}>重新讀取</button>}
    {enabled !== null && (pairedDesk
      ? <button type="button" disabled={saving} onClick={enterDesk}
          style={{padding:12,borderRadius:12,cursor:"pointer"}}>
          {enabled ? "確認相機與麥克風權限，登出並開啟櫃檯" : "登出並開啟櫃檯"}
        </button>
      : <p>這台裝置未配對成櫃檯，可遠端管理開關。首次授權請在已配對的櫃檯裝置登入此頁。</p>)}
  </>;
}

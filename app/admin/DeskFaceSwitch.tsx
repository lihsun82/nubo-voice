"use client";
import { useEffect, useRef, useState } from "react";

const url = "/api/desk-face";
export default function DeskFaceSwitch() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("正在讀取開關…");
  const serial = useRef(0), writing = useRef(false);
  async function refresh() {
    if (writing.current) return;
    const token = ++serial.current;
    try {
      const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      const data = await r.json();
      if (token !== serial.current) return;
      if (!r.ok || typeof data.enabled !== "boolean") throw new Error();
      setEnabled(data.enabled); setMessage(data.enabled ? "請在下方測試鏡頭。" : "已關閉，櫃檯使用原有語音流程。");
    } catch { if (token === serial.current) { setEnabled(null); setMessage("無法確認狀態，請重新讀取。"); } }
  }
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { serial.current++; window.removeEventListener("focus", refresh); };
  }, []);
  async function change() {
    if (enabled === null || writing.current) return;
    const desired = !enabled;
    writing.current = true; serial.current++; setSaving(true);
    try {
      const r = await fetch(url, { method: "PUT", cache: "no-store",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify({ enabled: desired }), signal: AbortSignal.timeout(6000) });
      const data = await r.json();
      if (!r.ok || typeof data.enabled !== "boolean") throw new Error();
      setEnabled(data.enabled);
      setMessage(data.enabled ? "已開啟。請在下方按「測試前鏡頭」。" : "已關閉。使用中的測試鏡頭會自行停止。");
      if (typeof BroadcastChannel === "function") {
        const bus = new BroadcastChannel("nubo-desk-face"); bus.postMessage({ enabled: data.enabled }); bus.close();
      }
    } catch { setEnabled(null); setMessage("無法確認儲存結果，請重新讀取。"); }
    finally { writing.current = false; setSaving(false); }
  }
  return <>
    <h2 style={{ margin: 0 }}>AinuboX1 臉部偵測測試</h2>
    <p style={{ margin: 0 }}>僅供管理員在此頁測試鏡頭。自動迎賓不需要開啟此測試。</p>
    <button type="button" role="switch" aria-label="AinuboX1 臉部偵測測試" aria-checked={enabled === true}
      disabled={saving || enabled === null} onClick={change}
      style={{ width: "fit-content", minHeight: 44, padding: "8px 18px", borderRadius: 24,
        border: "1px solid #8daac3", color: "#fff", background: enabled ? "#286653" : "#32496e", cursor: "pointer" }}>
      {saving ? "儲存中…" : enabled === null ? "狀態待確認" : enabled ? "已開啟 · 點選關閉" : "已關閉 · 點選開啟"}
    </button>
    <span role="status">{message}</span>
    {enabled === null && <button type="button" onClick={refresh}>重新讀取</button>}
    {enabled && <iframe title="AinuboX1 臉部偵測測試" src="/desk-face/panel.html" allow="camera 'self'; microphone 'none'"
      style={{width:"100%",height:72,border:0}} />}
  </>;
}

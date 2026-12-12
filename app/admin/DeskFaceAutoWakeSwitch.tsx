"use client";
import { useEffect, useRef, useState } from "react";

const url = "/api/desk-face/auto-wake";

export default function DeskFaceAutoWakeSwitch() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("正在讀取自動迎賓開關…");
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
      setEnabled(data.enabled);
      setMessage(data.enabled
        ? "已允許已配對的台中錦新館櫃檯平板進行自動迎賓測試；仍需在首頁按一次「啟用自動迎賓」。"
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

  async function change() {
    if (enabled === null || writing.current) return;
    writing.current = true;
    serial.current++;
    setSaving(true);
    try {
      const response = await fetch(url, {
        method: "PUT",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify({ enabled: !enabled }),
        signal: AbortSignal.timeout(6000),
      });
      const data = await response.json();
      if (!response.ok || typeof data.enabled !== "boolean") throw new Error();
      setEnabled(data.enabled);
      setMessage(data.enabled
        ? "已開啟測試權限。請在已配對的櫃檯首頁按「啟用自動迎賓」並允許鏡頭／麥克風權限。"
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

  return <>
    <h3 style={{ margin: 0 }}>NUBO Face Wake 智慧迎賓測試</h3>
    <p style={{ margin: 0 }}>獨立於原有 Google 臉部偵測測試。只允許已配對且 room=null 的櫃檯平板；鏡頭畫面在裝置本機分析，不錄影、不上傳、不辨識旅客身分。待命期間麥克風音軌立即停止，偵測到旅客後才啟動原有 NUBO Live 語音。</p>
    <button type="button" role="switch" aria-label="NUBO Face Wake 智慧迎賓測試"
      aria-checked={enabled === true} disabled={saving || enabled === null} onClick={change}
      style={{ width: "fit-content", minHeight: 44, padding: "8px 18px", borderRadius: 24,
        border: "1px solid #8daac3", color: "#fff", background: enabled ? "#286653" : "#32496e", cursor: "pointer" }}>
      {saving ? "儲存中…" : enabled === null ? "狀態待確認" : enabled ? "測試權限已開啟 · 點選關閉" : "測試權限已關閉 · 點選開啟"}
    </button>
    <span role="status">{message}</span>
    {enabled === null && <button type="button" onClick={refresh}>重新讀取</button>}
    <a href="/" style={{ width: "fit-content", color: "#a7f3e8" }}>開啟櫃檯首頁測試</a>
  </>;
}

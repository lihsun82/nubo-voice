"use client";
import { useEffect, useRef, useState } from "react";

import { isDeskMicMode, type DeskMicMode } from "@/lib/nubo-desk-speech";
import { deskHealth, staleMs, type DeskReport } from "@/lib/nubo-desk-health";

type Panel = {
  enabled: boolean; live: boolean; pairedDesk: boolean; role: "room" | "desk" | "preview";
  key: string | null; reports: DeskReport[]; now: number; micMode: DeskMicMode; absenceSeconds: number;
};
const url = "/api/desk-face/auto-wake";

async function readPanel(): Promise<Panel> {
  const response = await fetch(url, { headers: { "x-nubo-desk-panel":"1" }, cache:"no-store", signal:AbortSignal.timeout(4500) });
  const data = await response.json();
  if (!response.ok || typeof data.enabled !== "boolean" || typeof data.live !== "boolean" ||
      !isDeskMicMode(data.micMode) || !["room","desk","preview"].includes(data.role) ||
      data.pairedDesk !== (data.role === "desk") || !Array.isArray(data.reports)) {
    throw new Error("無法確認裝置，請重新登入後台。");
  }
  return data;
}

const access = () => Promise.all(["camera","microphone"].map(name =>
  navigator.permissions.query({name: name as PermissionName})));
const labels = { granted:"已允許", denied:"已封鎖", prompt:"待授權" };

export default function DeskFaceAutoWakeSwitch() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("正在讀取自動迎賓開關…");
  const [panel, setPanel] = useState<Panel|null>(null);
  const [permissions, setPermissions] = useState("");
  const [notice, setNotice] = useState("");
  const [entering, setEntering] = useState(false);
  const [mic,setMic] = useState<DeskMicMode|null>(null);
  const [seconds, setSeconds] = useState(6);
  const serial = useRef(0);
  const writing = useRef(false);

  function apply(data: Panel) {
    setPanel(data);
    setEnabled(data.enabled);
    setSeconds(data.absenceSeconds);
    setMic(data.micMode);
  }

  async function refresh(silent = false) {
    if (writing.current || document.hidden) return;
    const token = ++serial.current;
    try {
      const data = await readPanel();
      if (token !== serial.current) return;
      apply(data);
      if (!silent) setMessage("");
      if (data.role === "room") { setPermissions(""); setNotice(""); return; }
      // Read permission state only. The dashboard never opens the camera on load.
      try {
        const [camera, mic] = await access();
        if (token === serial.current) setPermissions("相機" + labels[camera.state] + " · 麥克風" + labels[mic.state]);
      } catch { if (token === serial.current) setPermissions("無法確認權限，請使用 Chrome"); }
    } catch {
      if (token === serial.current) { setPanel(null); setEnabled(null); setMessage("無法確認裝置或迎賓設定，請重新讀取。"); }
    }
  }

  useEffect(() => {
    const update = () => void refresh();
    update();
    const timer = window.setInterval(() => void refresh(true), 5000);
    window.addEventListener("focus", update);
    window.addEventListener("nubo:desk-paired", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      serial.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("nubo:desk-paired", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  async function change(delay?: number, mode?:DeskMicMode) {
    if (enabled === null || writing.current) return;
    writing.current = true;
    serial.current++;
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch(url, {
        method: "PUT",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(mode ? {micMode:mode} : delay === undefined ? { enabled: !enabled } : { absenceSeconds: delay }),
        signal: AbortSignal.timeout(6000),
      });
      const data = await response.json();
      if (!response.ok || typeof data.enabled !== "boolean") throw new Error();
      setSeconds(data.absenceSeconds ?? 6);
      setEnabled(data.enabled);
      if (mode) {
        if (data.micMode!==mode) throw new Error();
        setMic(mode);
      }
      setMessage(mode ? "收音模式已儲存。櫃檯約 5 秒內同步，從下一通電話生效。" : delay !== undefined ? "已儲存，櫃檯將在下次同步時套用。" : data.enabled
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
      void refresh(true);
    }
  }

  async function enterDesk() {
    if (writing.current || !panel || panel.role === "room" || enabled === null) return;
    writing.current = true;
    serial.current++;
    setSaving(true);
    setEntering(true);
    setNotice("正在確認本機身分…");
    let error = "無法確認本機配對，請檢查網路並允許網站儲存 Cookie。";
    async function signOutAndOpen() {
      error = "無法確認後台是否已登出，請重新整理。請勿將登入中的裝置交給旅客。";
      setNotice("正在登出後台並開啟櫃檯…");
      const res = await fetch("/api/admin/session",{method:"DELETE",headers:{"x-nubo-admin-action":"1"},signal:AbortSignal.timeout(6000)});
      if (!res.ok || (await res.json()).authenticated !== false) throw new Error();
      const session = await fetch("/api/admin/session",{cache:"no-store",signal:AbortSignal.timeout(5000)});
      if (!session.ok || (await session.json()).authenticated !== false) throw new Error();
      window.location.replace("/");
    }
    try {
      // Check the current signed binding again, even after a tab was left open.
      let current = await readPanel();
      apply(current);
      if (current.role === "room") return setNotice("客房鏡頭維持關閉。");
      if (current.role === "preview") {
        const paired = await fetch("/api/admin/pairing", {
          method: "POST", headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
          body: JSON.stringify({ thisDevice:true }), signal:AbortSignal.timeout(6000),
        });
        if (!paired.ok || (await paired.json()).paired !== true) throw new Error();
        current = await readPanel();
        apply(current);
        if (!current.pairedDesk) throw new Error();
      }
      if (!current.enabled && !enabled && panel.pairedDesk && current.key === panel.key) {
        // Preserve the existing camera-off path for a paired, manual desk.
        await signOutAndOpen();
        return;
      }
      if (!current.enabled || !current.live) {
        setNotice("本機已配對。請先開啟" + (!current.enabled ? "全館智慧迎賓" : "共用 Live 語音") + "，再啟動櫃檯。");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !navigator.permissions?.query ||
          !window.Worker || !window.createImageBitmap || !window.OffscreenCanvas) {
        return setNotice("此瀏覽器不支援完整偵測功能。請在本機 Chrome 開啟後台。");
      }
      error = "相機或麥克風無法使用。請關閉佔用鏡頭的程式，並在網站設定允許兩項權限後重試。";
      setNotice("請允許使用相機與麥克風。");
      const stream = await navigator.mediaDevices.getUserMedia({audio:true,video:{facingMode:"user"}});
      const usable = stream.getVideoTracks().some(t=>t.readyState==="live") && stream.getAudioTracks().some(t=>t.readyState==="live");
      stream.getTracks().forEach(track => track.stop());
      const grants = await access();
      if (!usable || grants.some(g => g.state !== "granted")) throw new Error();
      error = "配對或迎賓設定已變更，請重新確認。";
      const verified = await readPanel();
      apply(verified);
      if (!verified.pairedDesk || current.key !== verified.key || !verified.enabled || !verified.live) throw new Error();
      await signOutAndOpen();
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotAllowedError") error = "授權未完成。請到網站設定允許相機與麥克風，再重新啟動櫃檯。";
      setNotice(error);
    } finally {
      writing.current=false; setSaving(false); setEntering(false);
      void refresh(true);
    }
  }

  const room = panel?.role === "room";
  const ready = enabled && panel?.live;
  return <>
    <h3 style={{ margin: 0 }}>NUBO Face Wake 智慧迎賓</h3>
    <section data-desk-setup={panel?.role ?? "unknown"} style={{display:"grid",gap:10,padding:16,
      border:"1px solid #37586a",background:"#0b1b2d",borderRadius:14,lineHeight:1.5}}>
      <strong style={{color:"#b4f7e8"}}>{!panel ? "正在確認本機身分" : room ? "客房裝置 · 鏡頭已停用"
        : panel.pairedDesk ? "本機已配對櫃檯 · " + panel.key : "管理員預覽 · 本機未配對櫃檯"}</strong>
      {panel && !room && <>
        <span style={{fontSize:14}}>全館迎賓{enabled ? "已開啟" : "已關閉"} · 共用語音{panel.live ? "已開啟" : "已關閉"}</span>
        <span style={{fontSize:14,color:"#c9d8ec"}}>{permissions || "正在讀取權限…"}</span>
        {ready ? <small>允許相機和麥克風後會自動登出後台，前往櫃檯首頁。偵測畫面只在本機處理。</small>
          : <small>{!enabled ? "請先開啟下方的全館迎賓開關。" : <a style={{color:"#a7f3e8"}} href="#web-voice">請先開啟共用 Live 語音</a>}</small>}
        <button type="button" disabled={saving || enabled === null || (enabled && !panel.live && panel.pairedDesk)}
          onClick={enterDesk} style={{minHeight:48,padding:12,borderRadius:12,border:0,fontWeight:700,
            background:"#9be9d9",color:"#092b32",cursor:"pointer"}}>
          {entering ? "正在設定…" : panel.pairedDesk ? enabled ? "確認權限並啟動櫃檯" : "登出並開啟櫃檯（鏡頭關閉）" : "一鍵將本機設為櫃檯"}
        </button>
      </>}
      {notice && <span role="status" style={{color:"#ffe4ad"}}>{notice}</span>}
      {panel && ready && <div style={{display:"grid",gap:8,borderTop:"1px solid #344965",paddingTop:10}}>
        <strong style={{fontSize:14}}>櫃檯鏡頭狀態 · 每 5 秒更新</strong>
        {!panel.reports.length && <small>尚無櫃檯回報。請保持櫃檯首頁在前景。</small>}
        {panel.reports.map(r=>{
          const stale = panel.now - r.seen >= staleMs;
          const ok = !stale && r.state === "running";
          return <div key={r.key} data-desk-report={stale?"stale":r.state} style={{display:"grid",gap:2,fontSize:14}}>
            <small style={{color:"#afc5db"}}>{r.key === panel.key ? "本機" : "櫃檯"} · {r.key} · {new Date(r.seen).toLocaleTimeString("zh-TW",{timeZone:"Asia/Taipei",hour12:false})}</small>
            <span style={{color:ok?"#9be9d9":"#ffdc9b"}}>{stale ? "回報逾時，請檢查裝置與網路" : deskHealth[r.state]}</span>
          </div>;
        })}
      </div>}
    </section>
    <small>下方是全館迎賓開關。開啟後，只有已配對、已授權且使用共用語音的櫃檯會啟動鏡頭。待命時不開麥克風。</small>
    <button type="button" role="switch" aria-label="NUBO Face Wake 智慧迎賓"
      aria-checked={enabled === true} disabled={saving || enabled === null} onClick={() => void change()}
      style={{ width: "fit-content", minHeight: 44, padding: "8px 18px", borderRadius: 24,
        border: "1px solid #8daac3", color: "#fff", background: enabled ? "#286653" : "#32496e", cursor: "pointer" }}>
      {saving ? "儲存中…" : enabled === null ? "狀態待確認" : enabled ? "迎賓權限已開啟 · 點選關閉" : "迎賓權限已關閉 · 點選開啟"}
    </button>
    <div style={{padding:16,background:"#0e1a30",borderRadius:12,display:"grid",gap:10}}>
      <label style={{display:"flex",flexWrap:"wrap",gap:12,alignItems:"center"}}>
        <strong>櫃檯收音模式</strong>
        <select aria-label="櫃檯收音模式" value={mic??""} disabled={saving||enabled===null||!mic}
          style={{background:"#142d45",color:"white",borderRadius:10,padding:10,fontSize:16}}
          onChange={e=>{if(isDeskMicMode(e.target.value)) void change(undefined,e.target.value);}}>
          {!mic && <option value="">讀取中…</option>}
          <option value="normal">一般</option>
          <option value="smart">智慧</option>
          <option value="strict">嚴格</option>
        </select>
      </label>
      <span style={{color:"#a7f3e8",lineHeight:1.6}}>
        {mic==="normal" ? "沿用原本收音，通話期間不依嘴型過濾。"
          : mic==="smart" ? "主講者的嘴型與音量同步時才傳送語音。戴口罩時可面向鏡頭按住說話。"
          : mic==="strict" ? "需連續嘴動才傳送。其他人也在動嘴時會暫停，沒有手動收音按鍵。"
          : "正在讀取設定…"}
      </span>
      <small style={{lineHeight:1.65}}>只套用於已開啟智慧迎賓的 Live 櫃檯，從下一通生效。智慧與嚴格模式在平板本機分析嘴型，音訊暫存約 0.24 秒。多人同時說話仍可能混音，口罩、側臉或光線不足可能漏收。</small>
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
    <small>一般模式在畫面無人時倒數。智慧和嚴格模式在主講者離開時倒數，旁人不會接手通話。主講者回到原位會取消倒數。鏡頭異常或關閉迎賓會結束通話。</small>
    {message && <span role="status">{message}</span>}
    {enabled === null && <button type="button" onClick={() => void refresh()}>重新讀取</button>}
  </>;
}

"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./NuboGoogleHomePanel.module.css";

import { homeSetup } from "@/lib/nubo-home-setup";
import type { GoogleHomePayload } from "@/lib/google-home-native";
import { hasRelay, startRelay } from "./NuboHomeRelay";
import NuboHomeSettings from "./NuboHomeSettings";

export function X1SetupInstructions({ admin }: { admin: boolean }) {
  if (admin) return <NuboHomeSettings />;
  return <div className={styles.setup}>
    <h3>Google Home 設定</h3>
    <p>登入後可設定房間、配對 X1 並查看裝置清單。首次 Google 授權需要在 Android 的 AINUBO X1 App 完成。</p>
    <a className={styles.primary} href="/admin">登入後台取得 X1 設定碼</a>
  </div>;
}

export function X1Unlock({ onUnlock }: { onUnlock: (token: string) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function redeem() {
    setBusy(true); setError("");
    try {
      const data = await homeSetup({ action: "redeem", code });
      if (data.unlocked !== true || !data.token) throw new Error("請重新取得設定碼。");
      onUnlock(data.token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "連線失敗，請再試一次。");
    } finally { setBusy(false); }
  }
  return <form className={styles.panel} onSubmit={e => { e.preventDefault(); void redeem(); }}>
    <h2>解鎖 X1 智慧家庭設定</h2>
    <p>請在手機或電腦瀏覽器開啟 nubo.ainubo.com/admin，登入後點「取得 X1 設定碼」。</p>
    <label>一次性設定碼
      <input required inputMode="numeric" autoComplete="off" maxLength={8} pattern="[0-9]{8}"
        value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} placeholder="輸入 8 位數字" />
    </label>
    <small>進入後，掃描的住家、房間、裝置名稱及綁定狀態會暫時同步到產生設定碼的管理後台。5 分鐘後清除臨時資料。若另行啟用網頁控制，會持續同步裝置清單。</small>
    <button disabled={busy || code.length !== 8} type="submit">進入 Google Home 設定</button>
    {error && <p role="alert">{error}</p>}
    <small>只開放本機設定 5 分鐘。完成後請按「返回旅客首頁」。</small>
  </form>;
}

// An unlocked X1 reports a minimal inventory and accepts only room proposals.
// The browser never receives native credentials or a device-control channel.
export function X1RoomSync({ token, serial, scan, room, busy, selectable, bind, onLock }: {
  token: string; serial: { current: number }; scan?: GoogleHomePayload; room: string; busy: boolean;
  selectable: (name: string) => boolean; bind: (name: string) => void; onLock?: () => void;
}) {
  const [requested, setRequested] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [synced, setSynced] = useState<GoogleHomePayload>();
  const functions = useRef({ selectable, onLock });
  functions.current = { selectable, onLock };

  useEffect(() => {
    const revision = ++serial.current;
    let sending = false;
    let sent = false;
    let stopped = false;
    async function sync() {
      if (stopped || sending || document.visibilityState !== "visible") return;
      sending = true;
      try {
        const result = await homeSetup(sent ? { action: "poll", token } : {
          action: "sync", token, serial: revision,
          scan: scan ? {
            current: room,
            rooms: (scan.rooms ?? []).map(r => ({
              structure: r.structure, room: r.room, selectable: functions.current.selectable(r.room),
            })),
            devices: (scan.devices ?? []).map(d => ({
              structure: d.structure, room: d.room, device: d.device, controllable: !!d.controllable,
            })),
          } : null,
        });
        if (stopped) return;
        sent = true;
        setSynced(scan);
        setRequested(result.requested ?? null);
        setError("");
      } catch (e) {
        if (stopped) return;
        if (e instanceof Error && e.name === "HomeSessionExpired") {
          functions.current.onLock?.();
          return;
        }
        setError("未能同步至後台，稍後自動重試。");
      } finally { sending = false; }
    }
    void sync();
    const timer = window.setInterval(sync, 3000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [token, serial, scan, room]);

  const valid = requested === "" || (!!requested && scan?.rooms?.some(r => r.room === requested) && selectable(requested));
  if (error) return <p role="alert">{error}</p>;
  return <>
    {synced === scan && !!scan?.devices?.length && <EnableRemote token={token} busy={busy} />}
    {requested !== null && requested !== room && <div className={styles.box}>
      <strong>網頁後台要求{requested ? `綁定「${requested}」` : "解除房間綁定"}</strong>
      {!scan ? <p>請先掃描房間與裝置。</p> :
        !valid ? <p role="alert">房間名稱不符或有重複，請回網頁後台重選。</p> :
        <button type="button" disabled={busy} onClick={() => bind(requested)}>確認套用網頁設定</button>}
    </div>}
  </>;
}

function EnableRemote({ token, busy }: { token: string; busy: boolean }) {
  const [enabled, setEnabled] = useState(hasRelay);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function enable() {
    setPending(true);
    setError("");
    try { await startRelay(token); setEnabled(true); }
    catch (e) { setError(e instanceof Error ? e.message : "啟用失敗，請重試。"); }
    finally { setPending(false); }
  }
  if (enabled) return <p role="status">已啟用 Web App 控制。請返回旅客首頁，保持 X1 在前景連網。</p>;
  return <div className={styles.box}>
    <strong>讓管理員從 Web App 直接開關裝置</strong>
    <p>啟用後會持續同步裝置名稱與控制能力，僅限配對的管理員操作。這台 X1 須保持前景連網，可從網頁隨時解除，最長 180 天。</p>
    <button type="button" disabled={busy || pending} onClick={enable}>啟用 Web App 控制</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

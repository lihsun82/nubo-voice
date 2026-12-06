"use client";

import { useEffect, useState } from "react";
import styles from "./NuboGoogleHomePanel.module.css";

async function setup(body: { action: "issue" } | { action: "redeem"; code: string }) {
  const response = await fetch("/api/admin/google-home-code", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "連線失敗，請再試一次。");
  return data;
}

export function X1SetupInstructions({ admin }: { admin: boolean }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deadline, setDeadline] = useState(0);
  useEffect(() => {
    if (!deadline) return;
    const expire = () => {
      if (Date.now() >= deadline) {
        setCode(""); setDeadline(0); setError("設定碼已過期，請重新取得。");
      }
    };
    const timer = window.setTimeout(expire, Math.max(0, deadline - Date.now()) + 100);
    document.addEventListener("visibilitychange", expire);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", expire); };
  }, [deadline]);

  async function issue() {
    setBusy(true); setError(""); setCode(""); setDeadline(0);
    try {
      const data = await setup({ action: "issue" });
      if (!/^\d{8}$/.test(data.code)) throw new Error("設定碼無效，請再試一次。");
      setCode(data.code); setDeadline(Date.now() + data.validSeconds * 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "無法取得設定碼。");
    } finally { setBusy(false); }
  }

  return <div className={styles.setup}>
    <h3>在 AINUBO X1 連接 Google Home</h3>
    <ol>
      <li>在瀏覽器登入管理後台，取得一次性設定碼。</li>
      <li>從 Android 桌面開啟 AINUBO X1，連點首頁底部版本號 5 次。</li>
      <li>輸入設定碼，點「連接 Google Home」，授權後選擇預設房間。</li>
    </ol>
    {admin ? <div className={styles.actions}>
      <button type="button" disabled={busy} onClick={issue}>{code ? "重新產生設定碼" : "取得 X1 設定碼"}</button>
      {code && <div role="status"><strong className={styles.digits}>{code}</strong>
        <p>5 分鐘內限用一次，請勿轉傳。產生新碼會讓舊碼失效。</p></div>}
    </div> : <a className={styles.primary} href="/admin">登入後台取得 X1 設定碼</a>}
    {error && <p role="alert">{error}</p>}
    <small>授權、掃描與控制都在 X1 App 內完成，無須設定網頁智慧燈橋接。</small>
  </div>;
}

export function X1Unlock({ onUnlock }: { onUnlock: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function redeem() {
    setBusy(true); setError("");
    try {
      const data = await setup({ action: "redeem", code });
      if (data.unlocked !== true) throw new Error("請重新取得設定碼。");
      onUnlock();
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
    <button disabled={busy || code.length !== 8} type="submit">進入 Google Home 設定</button>
    {error && <p role="alert">{error}</p>}
    <small>只開放本機設定 5 分鐘。完成後請按「返回旅客首頁」。</small>
  </form>;
}

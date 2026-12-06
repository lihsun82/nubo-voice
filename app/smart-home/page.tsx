"use client";

import { useEffect, useState } from "react";
import NuboGoogleHomePanel from "@/components/NuboGoogleHomePanel";
import { X1SetupInstructions, X1Unlock } from "@/components/NuboX1Setup";
import styles from "@/components/NuboGoogleHomePanel.module.css";

export default function SmartHomePage() {
  const [admin, setAdmin] = useState<boolean>();
  const [app, setApp] = useState(false);
  const [pair, setPair] = useState<{ token: string; until: number }>();
  const until = pair?.until ?? 0;
  useEffect(() => {
    const detect = () => setApp("NuboNative" in window);
    detect();
    window.addEventListener("nubo-native-ready", detect);
    const abort = new AbortController();
    fetch("/api/admin/session", { cache: "no-store", signal: abort.signal })
      .then(async r => r.ok && (await r.json()).authenticated === true)
      .then(setAdmin).catch(() => setAdmin(false));
    return () => { abort.abort(); window.removeEventListener("nubo-native-ready", detect); };
  }, []);

  useEffect(() => {
    if (!until) return;
    const lock = () => setPair(undefined);
    const check = () => { if (Date.now() >= until) lock(); };
    const timeout = window.setTimeout(lock, Math.max(0, until - Date.now()));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pagehide", lock);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pagehide", lock);
    };
  }, [until]);

  return <main className={styles.page}>
    <div className={styles.line}>
      <h1>智慧家庭</h1>
      {app ? <a href="/" onClick={() => setPair(undefined)}>返回旅客首頁</a> : <a href="/admin">回管理後台</a>}
    </div>
    {admin === undefined ? <p>正在確認登入狀態…</p> :
      admin || (app && until > Date.now()) ? <NuboGoogleHomePanel admin={admin} token={pair?.token} onLock={() => setPair(undefined)} /> :
      app ? <X1Unlock onUnlock={token => setPair({ token, until: Date.now() + 300_000 })} /> :
      <section className={styles.panel}><X1SetupInstructions admin={false} /></section>}
  </main>;
}

"use client";

import { useEffect, useState } from "react";
import NuboGoogleHomePanel from "@/components/NuboGoogleHomePanel";
import styles from "@/components/NuboGoogleHomePanel.module.css";

type Access = "checking" | "paired" | "unpaired" | "browser" | "offline" | "disabled";

export default function SmartHomePage() {
  const [access, setAccess] = useState<Access>("checking");
  const [retry, setRetry] = useState(0);
  const native = access !== "browser";

  useEffect(() => {
    let active = true;
    let paired = false;
    let pending: AbortController | undefined;
    const checkPairing = async () => {
      if (pending || paired || !active) return;
      const cancel = new AbortController();
      pending = cancel;
      setAccess("checking");
      const timer = window.setTimeout(() => cancel.abort(), 10_000);
      try {
        const response = await fetch("/api/guest-config", {
          cache: "no-store", credentials: "same-origin", signal: cancel.signal,
        });
        if (!active || !("NuboNative" in window)) return;
        paired = response.ok;
        setAccess(paired ? "paired" : response.status === 401 ? "unpaired" :
          response.status === 409 ? "disabled" : "offline");
      } catch {
        if (active && "NuboNative" in window) setAccess("offline");
      } finally {
        window.clearTimeout(timer);
        pending = undefined;
      }
    };
    const detect = () => {
      if (!active) return;
      if ("NuboNative" in window) void checkPairing();
      else setAccess("browser");
    };
    detect();
    window.addEventListener("nubo-native-ready", detect);

    return () => {
      active = false;
      pending?.abort();
      window.removeEventListener("nubo-native-ready", detect);
    };
  }, [retry]);

  useEffect(() => {
    if (access !== "offline") return;
    const reconnect = () => setRetry(value => value + 1);
    window.addEventListener("online", reconnect);
    window.addEventListener("nubo:native-foreground", reconnect);
    return () => {
      window.removeEventListener("online", reconnect);
      window.removeEventListener("nubo:native-foreground", reconnect);
    };
  }, [access]);

  return <main className={styles.page}>
    <div className={styles.line}>
      <h1>AINUBO X1 智慧家庭</h1>
      <a href={native ? "/" : "/admin"}>{native ? "返回 NUBO" : "回管理後台"}</a>
    </div>
    {access === "checking" ? <section className={styles.panel}><p>正在確認 X1 與房間配對…</p></section> : null}
    {(access === "offline" || access === "disabled") && <section className={styles.panel}>
      <h2>{access === "disabled" ? "這間房的 NUBO 尚未啟用" : "暫時無法確認房間設定"}</h2>
      <p>{access === "disabled" ? "請在 NUBO 後台確認房間設定。" : "請檢查網路。已保留本機設定，不需重新配對。"}</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>重試</button>
    </section>}
    {access === "paired" ? <NuboGoogleHomePanel /> : null}
    {access === "unpaired" ? <section className={styles.panel}>
      <h2>這台 X1 尚未配對房間</h2>
      <p>先在 Web 後台的「客房 NUBO」為房間產生 10 位數配對碼，再回這台 X1 完成配對。</p>
      <a className={styles.primary} href="/pair">輸入房間配對碼</a>
    </section> : null}
    {access === "browser" ? <section className={styles.panel}>
      <div className={styles.line}>
        <h2>NUBO 雲端後端正常</h2>
        <span className={styles.ready}>已連線</span>
      </div>
      <p>Google Home 授權與燈光控制會在每間房的 AINUBO X1 App 本機執行；一般瀏覽器不會載入 Google Home 原生模組。</p>
      <p>請在要設定的房內平板開啟 X1，於首頁連點底部版本 5 次。</p>
      <a className={styles.primary} href="/admin">回客房 NUBO 後台</a>
    </section> : null}
  </main>;
}

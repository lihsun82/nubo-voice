"use client";

import { useEffect, useState } from "react";
import NuboGoogleHomePanel from "@/components/NuboGoogleHomePanel";
import styles from "@/components/NuboGoogleHomePanel.module.css";

type Access = "checking" | "paired" | "unpaired" | "browser";

export default function SmartHomePage() {
  const [native, setNative] = useState(false);
  const [access, setAccess] = useState<Access>("checking");

  useEffect(() => {
    let active = true;
    let checking = false;
    const checkPairing = async () => {
      if (checking || !active) return;
      checking = true;
      setAccess("checking");
      try {
        const response = await fetch("/api/guest-config", { cache: "no-store", credentials: "same-origin" });
        if (active && "NuboNative" in window) setAccess(response.ok ? "paired" : "unpaired");
      } catch {
        if (active && "NuboNative" in window) setAccess("unpaired");
      } finally {
        checking = false;
      }
    };
    const detect = () => {
      if (!active) return;
      const inX1 = "NuboNative" in window;
      setNative(inX1);
      if (inX1) void checkPairing();
      else setAccess("browser");
    };
    detect();
    window.addEventListener("nubo-native-ready", detect);

    return () => {
      active = false;
      window.removeEventListener("nubo-native-ready", detect);
    };
  }, []);

  return <main className={styles.page}>
    <div className={styles.line}>
      <h1>AINUBO X1 智慧家庭</h1>
      <a href={native ? "/" : "/admin"}>{native ? "返回 NUBO" : "回管理後台"}</a>
    </div>
    {access === "checking" ? <section className={styles.panel}><p>正在確認 X1 與房間配對…</p></section> : null}
    {native && access === "paired" ? <NuboGoogleHomePanel /> : null}
    {native && access === "unpaired" ? <section className={styles.panel}>
      <h2>這台 X1 尚未配對房間</h2>
      <p>先在 Web 後台的「客房 NUBO」為房間產生 10 位數配對碼，再回這台 X1 完成配對。</p>
      <a className={styles.primary} href="/pair">輸入房間配對碼</a>
    </section> : null}
    {!native && access === "browser" ? <section className={styles.panel}>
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

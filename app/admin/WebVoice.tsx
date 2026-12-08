"use client";

import { useEffect, useState } from "react";
import { DEFAULT_DELIVERY, DELIVERY, levelText, LIVE_MODEL, LIVE_OPTIONS, LIVE_SLIDERS, WEB_DEFAULTS, type WebVoiceSettings } from "@/lib/nubo-web-voice";
import styles from "./WebVoice.module.css";

export default function WebVoice() {
  const [settings, setSettings] = useState<WebVoiceSettings | null>(null);
  const [saved, setSaved] = useState<WebVoiceSettings | null>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("");
    void fetch("/api/admin/web-voice", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !data.settings) throw new Error();
        setSaved(data.settings);
        setSettings(data.settings);
      }).catch(() => {
        if (!controller.signal.aborted) setStatus("無法讀取共用語音設定，請重新載入。");
      });
    return () => controller.abort();
  }, [attempt]);

  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);

  // A second, open administrator screen should follow changes without
  // overwriting a local draft or racing a save in progress.
  useEffect(() => {
    if (dirty || saving || !saved) return;
    const controller = new AbortController();
    let busy = false;
    const refresh = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const response = await fetch("/api/admin/web-voice", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const { settings: next } = await response.json();
        if (!controller.signal.aborted && next && JSON.stringify(next) !== JSON.stringify(saved)) {
          setSettings(next);
          setSaved(next);
          setStatus("已載入其他裝置儲存的設定。");
        }
      } catch { /* Keep the last confirmed values until the connection returns. */ }
      finally { busy = false; }
    };
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [dirty, saved, saving]);

  async function save() {
    if (!settings || saving) return;
    setSaving(true);
    setStatus("");
    try {
      const response = await fetch("/api/admin/web-voice", {
        method: "PUT", headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(settings), cache: "no-store", redirect: "error",
      });
      const data = await response.json();
      if (!response.ok || !data.settings) throw new Error(data.error || "儲存失敗。");
      setSettings(data.settings);
      setSaved(data.settings);
      setStatus("已同步至 X1 與網頁版，下一通生效。");
    } catch (error) {
      setStatus(error instanceof Error && error.message.includes("。") ? error.message : "設定未儲存，請再試一次。");
    } finally { setSaving(false); }
  }

  if (!settings || !saved) return <div className={styles.panel}>
    <p role="status">{status || "正在讀取共用語音設定…"}</p>
    {status && <button type="button" onClick={() => setAttempt(n => n + 1)}>重新載入</button>}
  </div>;

  function change(patch: Partial<WebVoiceSettings>) {
    setSettings(old => old && ({ ...old, ...patch }));
    setStatus("");
  }

  return <div className={styles.panel}>
    <p className={styles.current}>目前設定 · {saved.enabled ? "GPT-Live-1.1 / " + (saved.voice[0].toUpperCase() + saved.voice.slice(1)) : "原有語音設定"}</p>
    <p>管理員與已配對的客房共用這組設定。X1 和網頁版從下一通開始套用，櫃檯維持原設定。</p>
    <label>共用語音核心
      <select aria-label="共用語音核心" value={settings.enabled ? LIVE_MODEL : "original"} disabled={saving}
        onChange={e => change({ enabled: e.target.value === LIVE_MODEL })}>
        <option value={LIVE_MODEL}>GPT-Live-1.1</option>
        <option value="original">沿用原有語音設定</option>
      </select>
    </label>
    {settings.enabled && <>
      <label>聲線
        <select aria-label="共用聲線" value={settings.voice} disabled={saving}
          onChange={e => change({ voice: e.target.value as WebVoiceSettings["voice"] })}>
          {Object.entries(LIVE_OPTIONS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {settings.voice === "gleam" && <p>實際使用北美女聲 Gleam，語氣參考 Sol。</p>}
      <div className={styles.tuning}>
        <h3>共用聲線微調</h3>
        <p>數值會轉成語氣指令，實際聽感會略有差異。</p>
        {LIVE_SLIDERS.map(({ key, label, min, max, step }) => (
          <label key={key}>
            <span>{label}<output>{key === "speed" ? settings[key].toFixed(2) : settings[key]}</output></span>
            <input type="range" min={min} max={max} step={step} value={settings[key]} disabled={saving}
              aria-label={label} onChange={e => change({ [key]: e.target.valueAsNumber })} />
          </label>
        ))}
      </div>
      <details className={styles.advanced}>
        <summary>進階語氣微調{Object.values(settings.delivery).some(Boolean) ? " · 已調整" : ""}</summary>
        <div className={styles.tuning}>
          <p>中央沿用原設定，往左右各有兩段。台灣口音只影響華語。</p>
          {DELIVERY.map(({ key, label, low, high }) => {
            const value = settings.delivery[key];
            const text = levelText(value, low, high);
            return <label key={key}>
              <span>{label}<output>{text}</output></span>
              <input type="range" min={-2} max={2} step={1} value={value} disabled={saving}
                aria-label={label} aria-valuetext={text}
                onChange={e => change({ delivery: { ...settings.delivery, [key]: e.target.valueAsNumber } })} />
              <span className={styles.ends}><small>{low}</small><small>{high}</small></span>
            </label>;
          })}
          <button type="button" disabled={saving} onClick={() => change({ delivery: DEFAULT_DELIVERY })}>重設進階語氣</button>
        </div>
      </details>
    </>}
    <button className={styles.save} type="button" disabled={saving} onClick={() => void save()}>
      {saving ? "正在儲存…" : "儲存並同步至 X1 和網頁版"}
    </button>
    <p role="status">{status || (dirty ? "變更尚未儲存。" : "回到首頁按「點我說話」即可通話。")}</p>
    <div className={styles.actions}>
      <button type="button" disabled={saving} onClick={() => change(WEB_DEFAULTS)}>恢復預設</button>
      <a href="/">開啟 NUBO 首頁</a>
    </div>
  </div>;
}

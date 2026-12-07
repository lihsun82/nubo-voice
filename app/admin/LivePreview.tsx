"use client";

import { useEffect, useRef, useState } from "react";
import { isLiveSettings, LIVE_DEFAULTS, LIVE_OPTIONS, LIVE_SLIDERS, type LiveSettings } from "./live-preview";
import { startPreview } from "./live-connection";
import styles from "./LivePreview.module.css";

const LOCAL_KEY = "nubo_admin_live_preview_v1";

export default function LivePreview({ exit }: { exit: () => void }) {
  const [settings, setSettings] = useState(LIVE_DEFAULTS);
  const [status, setStatus] = useState("");
  const [active, setActive] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null");
      if (isLiveSettings(saved)) setSettings(saved);
    } catch { /* Private browsers can deny storage. */ }
    const end = () => stop.current?.();
    const hidden = () => { if (document.hidden) end(); };
    window.addEventListener("pagehide", end);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", end);
      document.removeEventListener("visibilitychange", hidden);
      end();
    };
  }, []);

  function start() {
    if (!audio.current || stop.current) return;
    setBlocked(false);
    setActive(true);
    stop.current = startPreview(settings, audio.current, setStatus, message => {
      stop.current = null;
      setActive(false);
      setBlocked(false);
      setStatus(message);
    }, () => setBlocked(true));
  }

  function save() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(settings));
      setStatus("試講設定已儲存在此瀏覽器。");
    } catch {
      setStatus("瀏覽器未允許儲存，設定只在本次試講有效。");
    }
  }

  return <div className={styles.preview}>
    <label>聲線
      <select aria-label="試講聲線" value={settings.voice} disabled={active}
        onChange={e => { setSettings({ ...settings, voice: e.target.value as LiveSettings["voice"] }); setStatus(""); }}>
        {Object.entries(LIVE_OPTIONS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    {settings.voice === "gleam" && <p>以 Gleam 模擬 Sol 的放鬆語調。ChatGPT 的 Sol 原聲目前未開放給 API 使用。</p>}
    <div className={styles.call}>
      <button className={active ? styles.stop : styles.start} type="button"
        onClick={() => active ? stop.current?.() : start()}>{active ? "停止試講" : "開始試講"}</button>
      <audio ref={audio} autoPlay controls={blocked} hidden={!blocked} />
      {blocked && <p>瀏覽器暫停了聲音，請按播放鍵。</p>}
      <p role="status" aria-live="polite">{status || "按下開始後才會啟用麥克風。試講按時間計費，每次最多 90 秒。"}</p>
    </div>
    <div id="tuning" className={styles.tuning}>
      <h3>試講微調</h3>
      <p>用語氣指令調整，實際聽感會略有差異。停止試講後可再修改。</p>
      {LIVE_SLIDERS.map(({ key, label, min, max, step }) => (
        <label key={key}>
          <span>{label}<output>{key === "speed" ? settings[key].toFixed(2) : settings[key]}</output></span>
          <input type="range" min={min} max={max} step={step} value={settings[key]} disabled={active}
            aria-label={label} onChange={e => { setSettings({ ...settings, [key]: e.target.valueAsNumber }); setStatus(""); }} />
        </label>
      ))}
    </div>
    <div className={styles.actions}>
      <button type="button" disabled={active} onClick={save}>儲存到此瀏覽器</button>
      <button type="button" disabled={active} onClick={() => {
        setSettings(LIVE_DEFAULTS); setStatus("已恢復試講預設。若要保留，請按儲存。");
      }}>恢復試講預設</button>
    </div>
    <button type="button" onClick={exit}>返回客房聲線設定</button>
  </div>;
}

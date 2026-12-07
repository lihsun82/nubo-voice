"use client";

import { useEffect, useState } from "react";
import AdminTools from "./AdminTools";
import LivePreview from "./LivePreview";
import { LIVE_MODEL } from "./live-preview";
import { NuboRoomPhotoSettings } from "@/components/NuboRoomPhotoSettings";
import {
  NUBO_DEFAULT_VOICE_PROFILE,
  NUBO_GEMINI_VOICES,
  NUBO_OPENAI_VOICES,
  NUBO_PERSONALITY_OPTIONS,
  type NuboVoiceEngine,
  type NuboVoiceProfile,
} from "@/lib/nubo-voice-profile";
import {
  NUBO_DEFAULT_VOICE_TUNING,
  readNuboVoiceTuning,
  type NuboVoiceTuning,
} from "@/lib/nubo-voice-tuning";
import type { NuboGuestRuntimeConfig } from "@/lib/nubo-guest-features";

type AdminConfig = NuboGuestRuntimeConfig & { updatedAt: string };
type AdminSession = { authenticated: boolean; email: string | null; clientId: string | null; configured: boolean };
type LineStatus = {
  state: "ready" | "delivered" | "quota_exhausted" | "failed";
  at: string | null;
  retryAfterSeconds: number;
  deliveryMode: string;
};
const TUNING: Array<{ key: keyof NuboVoiceTuning; label: string; min: number; max: number; step: number }> = [
  { key: "speed", label: "語速", min: 0.85, max: 1.15, step: 0.01 },
  { key: "perceivedPitch", label: "感知音高", min: -30, max: 30, step: 1 },
  { key: "brightness", label: "明亮度", min: -8, max: 8, step: 0.5 },
  { key: "warmth", label: "溫暖度", min: -8, max: 8, step: 0.5 },
  { key: "presence", label: "清晰度", min: -8, max: 8, step: 0.5 },
  { key: "compression", label: "動態壓縮", min: 0, max: 100, step: 1 },
  { key: "outputGain", label: "輸出音量", min: 0.7, max: 1.3, step: 0.01 },
  { key: "cadence", label: "頓挫感", min: 0, max: 100, step: 1 },
  { key: "emotion", label: "情感", min: 0, max: 100, step: 1 },
  { key: "fillers", label: "語助詞", min: 0, max: 100, step: 1 },
  { key: "relaxed", label: "放鬆感", min: 0, max: 100, step: 1 },
];

const card: React.CSSProperties = {
  background: "#152039", border: "1px solid #32496e", borderRadius: 18,
  padding: 22, display: "grid", gap: 16,
};
const input: React.CSSProperties = {
  width: "100%", padding: 12, borderRadius: 10, border: "1px solid #5b7194",
  background: "#0b1427", color: "#fff", fontSize: 16,
};
const button: React.CSSProperties = {
  padding: "11px 18px", borderRadius: 10, border: "1px solid #85a7d2",
  background: "#31578c", color: "#fff", cursor: "pointer", fontSize: 15,
};

export default function AdminPage() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [lineStatus, setLineStatus] = useState<LineStatus | null>(null);
  const [profile, setProfile] = useState<NuboVoiceProfile>(NUBO_DEFAULT_VOICE_PROFILE);
  const [tuning, setTuning] = useState<NuboVoiceTuning>(NUBO_DEFAULT_VOICE_TUNING);
  const [idle, setIdle] = useState(30);
  const [wakeWords, setWakeWords] = useState("");
  const [pairCode, setPairCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // Preview is a browser-only mode. It must never become a guest voice engine.
  const [web, setWeb] = useState(false);
  const [preview, setPreview] = useState(false);
  const [focusVoice, setFocusVoice] = useState(false);

  const loadConfig = async () => {
    const response = await fetch("/api/admin/config", { cache: "no-store" });
    if (!response.ok) throw new Error("無法讀取後台設定");
    const value = await response.json() as AdminConfig;
    setConfig(value);
    setIdle(value.idleSeconds);
    setWakeWords(value.wakeWords.join("、"));
    setProfile((value.voiceProfile as NuboVoiceProfile | null) ?? NUBO_DEFAULT_VOICE_PROFILE);
    setTuning(value.voiceTuning as NuboVoiceTuning | null || readNuboVoiceTuning());
  };

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const browser = !("NuboNative" in window);
    let trial = params.get("preview") === LIVE_MODEL;
    try {
      if (params.has("login") && sessionStorage.getItem("nubo_return_preview") === LIVE_MODEL) trial = true;
      sessionStorage.removeItem("nubo_return_preview");
    } catch { /* The normal voice menu remains available without storage. */ }
    setWeb(browser);
    setPreview(browser && trial);
    setFocusVoice((browser && trial) || window.location.hash === "#voice");
    if (params.has("login_error")) {
      setMessage("Google 登入未完成，請重新選擇指定的管理員帳號。");
    }
    if (params.has("login") || params.has("login_error")) {
      window.history.replaceState(window.history.state, "", browser && trial ? "/admin?preview=" + LIVE_MODEL + "#voice" : "/admin");
    }
    void fetch("/api/admin/session", { cache: "no-store" })
      .then((response) => response.json())
      .then(async (value: AdminSession) => {
        if (!active) return;
        setSession(value);
        if (value.authenticated) await loadConfig();
      })
      .catch(() => { if (active) setMessage("無法連接後台，請重新整理。"); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!session?.authenticated) return;
    let active = true;
    const refresh = async () => {
      const response = await fetch("/api/notify/arrival-intent", { cache: "no-store" });
      if (response.ok && active) setLineStatus(await response.json() as LineStatus);
    };
    void refresh().catch(() => undefined);
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session?.authenticated]);

  useEffect(() => {
    if (!focusVoice || !config || !session?.authenticated) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById("voice")?.scrollIntoView();
      setFocusVoice(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusVoice, config, session?.authenticated]);

  function showPreview(enabled: boolean) {
    setPreview(enabled);
    setFocusVoice(true);
    const url = new URL(window.location.href);
    if (enabled) url.searchParams.set("preview", LIVE_MODEL);
    else url.searchParams.delete("preview");
    url.hash = "voice";
    window.history.replaceState(window.history.state, "", url);
  }

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(patch),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "儲存失敗");
      setConfig(value as AdminConfig);
      if ("voiceProfile" in patch) setProfile(value.voiceProfile ?? NUBO_DEFAULT_VOICE_PROFILE);
      setMessage("voiceProfile" in patch
        ? "客房聲線已儲存，下一通生效。櫃檯仍使用 Gemini Live · Leda。"
        : "已儲存。已配對的旅客平板會在數秒內同步。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "儲存失敗");
    } finally {
      setBusy(false);
    }
  };

  const pair = async (thisDevice: boolean) => {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/pairing", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify({ thisDevice }),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "配對失敗");
      if (thisDevice) setMessage("這台裝置已配對，可以接收後台設定。");
      else setPairCode(value.code);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "配對失敗");
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    if (preview) showPreview(false);
    await fetch("/api/admin/session", {
      method: "DELETE", headers: { "x-nubo-admin-action": "1" },
    });
    setSession((value) => value ? { ...value, authenticated: false, email: null } : value);
    setConfig(null);
    setPairCode("");
    setMessage("");
    setLineStatus(null);
  };

  const voices = profile.engine === "gemini" ? NUBO_GEMINI_VOICES : NUBO_OPENAI_VOICES;

  return (
    <main id="admin-top" data-nubo-voice-settings="true" style={{ minHeight: "100vh", background: "#091222", color: "#edf5ff", padding: "24px 16px", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ width: "min(880px, 100%)", margin: "auto", display: "grid", gap: 20 }}>
        <header>
          <h1 style={{ margin: "0 0 8px", fontSize: "clamp(24px, 5vw, 34px)", lineHeight: 1.25, letterSpacing: "-0.02em" }}>AINUBO 管理後台</h1>
          <p style={{ color: "#b7c9e3", margin: 0, lineHeight: 1.6 }}>管理櫃檯與各房 NUBO、智慧裝置、工作及帳號。</p>
        </header>
        {message ? <p role="status" style={{ padding: 12, background: "#263a5a", borderRadius: 10 }}>{message}</p> : null}
        {!session ? <p>正在檢查登入狀態…</p> : !session.configured ? (
          <section style={card}>Google 後台登入尚未設定完成。</section>
        ) : !session.authenticated ? (
          <section style={card}>
            <h2>管理員登入</h2>
            <p>請使用指定的 Google 帳號登入。</p>
            <a href="/api/google/oauth/start?mode=admin" onClick={() => {
              if (preview) {
                try { sessionStorage.setItem("nubo_return_preview", LIVE_MODEL); } catch { /* optional */ }
              }
            }} style={{
              ...button, display: "inline-flex", alignItems: "center", justifyContent: "center",
              width: "fit-content", textDecoration: "none", background: "#fff", color: "#202124",
            }}>使用 Google 帳戶登入</a>
            <small>AINUBO X1 會開啟安全瀏覽器；登入完成後會直接進入管理後台。</small>
          </section>
        ) : config ? (
          <>
            <section style={{ ...card, padding: "12px 16px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <span>已登入：{session.email}</span>
                <button type="button" style={button} onClick={() => void logout()}>登出</button>
              </div>
            </section>
            {web && <button type="button" style={{ ...button, background: "#153849", color: "#a7f3e8", borderColor: "#559995" }}
              onClick={() => showPreview(true)}>GPT-Live-1.1 · Sol 風格試講</button>}
            <AdminTools />
            <section id="room-photos" style={card}>
              <NuboRoomPhotoSettings fieldStyle={input} buttonStyle={button} />
            </section>
            <section id="notifications" style={card}>
              <h2>LINE 群組通知</h2>
              <p>{lineStatus?.state === "quota_exhausted"
                ? "LINE 已達本月訊息額度；目前入住、訂房通知無法送達。請到 LINE 官方帳號後台提高方案或加購額度。"
                : lineStatus?.state === "delivered"
                  ? "最近一次通知已送達 LINE。"
                  : lineStatus?.state === "failed"
                    ? "最近一次 LINE 通知失敗，請檢查 LINE 帳號與 Relay。"
                    : "尚無近期通知結果。"}</p>
              {lineStatus?.at ? <small>最後結果：{new Date(lineStatus.at).toLocaleString("zh-TW")}</small> : null}
              {lineStatus?.state === "quota_exhausted" && lineStatus.retryAfterSeconds > 0
                ? <small>為避免重複發送，暫停嘗試 {lineStatus.retryAfterSeconds} 秒。</small> : null}
            </section>
            <section id="pairing" style={card}>
              <h2>配對櫃檯 NUBO 裝置</h2>
              <p>這裡保留櫃檯的全館設定。客房裝置請到上方「客房 NUBO」選擇房號後產生配對碼。配對碼 10 分鐘有效。</p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" style={button} disabled={busy} onClick={() => void pair(true)}>配對這台裝置</button>
                <button type="button" style={button} disabled={busy} onClick={() => void pair(false)}>產生其他平板配對碼</button>
              </div>
              {pairCode ? <strong style={{ fontSize: 24, letterSpacing: 3 }}>配對碼：{pairCode}</strong> : null}
            </section>
            <section id="media" style={card}>
              <h2>旅客音樂播放</h2>
              <label><input type="checkbox" checked={config.musicEnabled} disabled={busy}
                onChange={(event) => void save({ musicEnabled: event.target.checked })} /> 允許旅客使用音樂／YouTube 播放</label>
              <small>目前關閉時，旅客頁不顯示播放器，語音也不觸發播放。</small>
            </section>
            <section id="wake" style={card}>
              <h2>待機與喚醒詞</h2>
              <label>無對話後待機秒數
                <input style={input} type="number" min={10} max={300} value={idle}
                  onChange={(event) => setIdle(Number(event.target.value))} />
              </label>
              <label>喚醒詞（用頓號或逗號分隔）
                <textarea style={input} rows={2} value={wakeWords}
                  onChange={(event) => setWakeWords(event.target.value)} />
              </label>
              <button type="button" style={button} disabled={busy} onClick={() => void save({
                idleSeconds: idle,
                wakeWords: wakeWords.split(/[、,，\n]+/).map((word) => word.trim()).filter(Boolean),
              })}>儲存待機與喚醒詞</button>
            </section>
            <section id="voice" style={card}>
              <h2>語音設定</h2>
              {preview
                ? <p style={{ margin: 0, color: "#98e9dd" }}>僅在這個瀏覽器試講，客房與櫃檯設定不變。</p>
                : <p>聲線套用於已配對的客房，櫃檯維持原聲線。</p>}
              {!preview && profile.engine === "openai" && <small>已配對且啟用的客房可直接通話，管理員登出後仍可使用。房客無需輸入授權碼。</small>}
              <label>語音核心
                <select style={input} aria-label="語音核心" value={preview ? LIVE_MODEL : profile.engine} onChange={(event) => {
                  if (web && event.target.value === LIVE_MODEL) return showPreview(true);
                  const engine = event.target.value as NuboVoiceEngine;
                  if (preview) showPreview(false);
                  if (engine !== profile.engine) setProfile({ ...profile, engine, voice: engine === "gemini" ? "Leda" : "shimmer" });
                }}>
                  <option value="gemini">Gemini Live</option>
                  <option value="openai">OpenAI Realtime</option>
                  {web && <option value={LIVE_MODEL}>GPT-Live-1.1（網頁試講）</option>}
                </select>
              </label>
              {preview ? <LivePreview exit={() => showPreview(false)} /> : <>
              <label>聲線
                <select style={input} value={profile.voice} onChange={(event) => setProfile({ ...profile, voice: event.target.value as NuboVoiceProfile["voice"] })}>
                  {voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}（{voice.genderLabel}）</option>)}
                </select>
              </label>
              <label>對話風格
                <select style={input} value={profile.personality} onChange={(event) => setProfile({ ...profile, personality: event.target.value as NuboVoiceProfile["personality"] })}>
                  {NUBO_PERSONALITY_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" style={button} disabled={busy} onClick={() => void save({ voiceProfile: profile })}>儲存聲線</button>
                <button type="button" style={button} disabled={busy} onClick={() => void save({ voiceProfile: null })}>恢復預設聲線</button>
              </div>
              </>}
            </section>
            {!preview && <section id="tuning" style={card}>
              <h2>聲線微調</h2>
              <p>{config.voiceTuning ? "後台已指定調音數據" : "目前沿用各平板已儲存的調音數據。若在原平板登入後台，以下會帶入該平板的數據。"}</p>
              {TUNING.map((control) => (
                <label key={control.key} style={{ display: "grid", gap: 6 }}>
                  <span>{control.label}：{tuning[control.key]}</span>
                  <input type="range" min={control.min} max={control.max} step={control.step}
                    value={tuning[control.key]} onChange={(event) => setTuning({
                      ...tuning, [control.key]: Number(event.target.value),
                    })} />
                </label>
              ))}
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" style={button} disabled={busy} onClick={() => void save({ voiceTuning: tuning })}>儲存調音</button>
                <button type="button" style={button} disabled={busy} onClick={() => void save({ voiceTuning: null })}>改回平板原有調音</button>
              </div>
            </section>}
            <a href="#admin-top" style={{ color: "#a6e5ff" }}>回到後台頂端 ↑</a>
          </>
        ) : <p>正在載入設定…</p>}
      </div>
    </main>
  );
}

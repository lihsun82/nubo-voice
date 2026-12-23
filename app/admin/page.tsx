"use client";

import { useEffect, useState } from "react";
import TestGoogleLogin from "./TestGoogleLogin";
import DeskAvatarControls from "./DeskAvatarControls";
import Wake201 from "./Wake201";
import AdminTools from "./AdminTools";
import WebVoice from "./WebVoice";
import DeskFaceSwitch from "./DeskFaceSwitch";
import { PAIRING_EVENT } from "./DeskVisionStatus";
import { NUBO_WEB_VERSION } from "@/lib/nubo-web-releases";
import DeskFaceAutoWakeSwitch from "./DeskFaceAutoWakeSwitch";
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
type AdminSession = { popup?: boolean; authenticated: boolean; email: string | null; clientId: string | null; configured: boolean };
type LineStatus = {
  staff?: {kind:string;label:string;at?:string;state?:"pending"|"accepted"|"failed"|"partial"|"limited"}[];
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
  const [selectedWake, setSelectedWake] = useState("");
  const [wakeNotice, setWakeNotice] = useState("");
  const [micNotice, setMicNotice] = useState("");
  const wakeOptions=wakeWords.split(/[、,，\n]+/).map(word=>word.trim()).filter(Boolean);
  const wakeLabel=(word:string)=>word.replace(/\s*nubo/ig," NUBO").trim();
  const wakeKey=(word:string)=>wakeLabel(word).toLowerCase();
  const choices=wakeOptions.filter((word,i)=>wakeOptions.findIndex(v=>wakeKey(v)===wakeKey(word))===i);
  const phrase=choices.find(word=>wakeKey(word)===wakeKey(selectedWake)) ?? choices[0] ?? "";
  const [pairCode, setPairCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const loadConfig = async () => {
    const response = await fetch("/api/admin/config", { cache: "no-store" });
    if (!response.ok) throw new Error("無法讀取後台設定");
    const value = await response.json() as AdminConfig;
    setConfig(value);
    setIdle(value.idleSeconds);
    setWakeWords(value.wakeWords.join("、"));
    setSelectedWake(value.roomWakePhrase || value.wakeWords[0] || "");
    setProfile((value.voiceProfile as NuboVoiceProfile | null) ?? NUBO_DEFAULT_VOICE_PROFILE);
    setTuning(value.voiceTuning as NuboVoiceTuning | null || readNuboVoiceTuning());
  };

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    if (params.has("preview")) {
      window.history.replaceState(window.history.state, "", "/admin#web-voice");
    }
    if (params.has("login_error")) {
      setMessage("Google 登入未完成，請重新選擇指定的管理員帳號。");
    }
    if (params.has("login") || params.has("login_error")) {
      window.history.replaceState({}, "", "/admin");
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
    if (!config || !["#notifications", "#web-voice", "#voice", "#desk-face", "#desk-avatar", "#wake", "#pairing"].includes(window.location.hash)) return;
    const id = window.location.hash === "#voice" ? "web-voice" : window.location.hash.slice(1);
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [Boolean(config)]);

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    setMessage("");
    const isWake="roomWakeEnabled" in patch || "roomWakePhrase" in patch;
    if(isWake) setWakeNotice("");
    try {
      const response = await fetch("/api/admin/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(patch),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "儲存失敗");
      setConfig(value as AdminConfig);
      if(isWake) {
        setWakeNotice(value.roomWakeEnabled ? "已儲存，客房將在可用時自動待命。" : "已儲存，客房自動喚醒已關閉。");
        if("roomWakePhrase" in patch) setSelectedWake(value.roomWakePhrase);
      }
      if ("voiceProfile" in patch) setProfile(value.voiceProfile ?? NUBO_DEFAULT_VOICE_PROFILE);
      setMessage("voiceProfile" in patch
        ? "已儲存客房備用聲線，櫃檯維持原設定。"
        : "已儲存。已配對的旅客平板會在數秒內同步。");
    } catch (error) {
      if(isWake) setWakeNotice(error instanceof Error ? error.message : "儲存失敗");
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
      if (thisDevice) {
        if (value.paired !== true) throw new Error("無法確認配對，請再試一次。");
        setPairCode("");
        setMessage("已收到配對回覆，請以智慧迎賓區的本機配對狀態為準。");
        window.dispatchEvent(new Event(PAIRING_EVENT));
        window.location.hash = "desk-face";
        document.getElementById("desk-face")?.scrollIntoView();
      }
      else setPairCode(value.code);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "配對失敗");
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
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
      <div style={{ width: "min(880px, 100%)", margin: "auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 20 }}>
        <header>
          <h1 style={{ margin: "0 0 8px", fontSize: "clamp(24px, 5vw, 34px)", lineHeight: 1.25, letterSpacing: "-0.02em" }}>AINUBO 管理後台</h1>
          <p style={{ color: "#b7c9e3", margin: 0, lineHeight: 1.6 }}>NUBO {NUBO_WEB_VERSION} · 管理櫃檯與各房裝置、工作及帳號。</p>
        </header>
        {message ? <p role="status" style={{ padding: 12, background: "#263a5a", borderRadius: 10 }}>{message}</p> : null}
        {!session ? <p>正在檢查登入狀態…</p> : !session.configured ? (
          <section style={card}>{session.popup ? "櫃檯測試站尚待設定 Google 網頁用戶端 ID 與管理員信箱。請勿更改 Android X1。" : "Google 後台登入尚未設定完成。"}</section>
        ) : !session.authenticated && session.popup && session.clientId ? (
          <section style={card}><TestGoogleLogin clientId={session.clientId} /></section>
        ) : !session.authenticated ? (
          <section style={card}>
            <h2>管理員登入</h2>
            <p>請使用指定的 Google 帳號登入。</p>
            <a href="/api/google/oauth/start?mode=admin" style={{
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
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
              <a style={{ ...button, color: "#c0fff1", background: "#154448", textDecoration: "none" }} href="/admin/usage">裝置與需求分析</a>
              <a style={{ ...button, color: "#c0fff1", background: "#154448", textDecoration: "none" }} href="/admin/usage/services">語音營運報表</a>
              <a style={{ ...button, color: "#a7f3e8", background: "#153849", textDecoration: "none" }} href="#web-voice">語音與旋律設定</a>
              <a style={{ ...button, textDecoration: "none" }} href="#notifications">LINE 群組通知</a>
              <a style={{ ...button, textDecoration: "none" }} href="#wake">客房語音喚醒</a>
              <a style={{ ...button, textDecoration: "none" }} href="#desk-face">智慧迎賓設定 · AinuboX1 Vision 2.1.2 · 眼球追蹤模型</a>
              <a style={{ ...button, textDecoration: "none" }} href="#desk-avatar">人形動態設定</a>
              <a style={{ ...button, textDecoration: "none" }} href="/">開啟 NUBO 首頁</a>
            </div>
            <AdminTools />
            <section id="desk-avatar" style={{ ...card, scrollMarginTop: 12 }}>
              <DeskAvatarControls buttonStyle={button} />
            </section>
            <section id="desk-face" style={{ ...card, scrollMarginTop: 12 }}>
              <DeskFaceAutoWakeSwitch />
              <div style={{ height: 1, background: "#32496e", margin: "8px 0" }} />
              <DeskFaceSwitch />
            </section>
            <section id="room-photos" style={card}>
              <NuboRoomPhotoSettings fieldStyle={input} buttonStyle={button} />
            </section>
            <section id="notifications" style={card}>
              <h2>LINE 群組通知</h2>
              <p>旅客提出訂房、備品或入住需求時通知值班群組。以下為本次服務啟動後，各類最近一次的傳送結果。</p>
              {lineStatus?.staff?.map(row => (
                <div key={row.kind} style={{display:"flex",justifyContent:"space-between",gap:8,padding:"12px 0",borderBottom:"1px solid #8798ac44"}}>
                  <strong>{row.label}</strong>
                  <div style={{textAlign:"right",color:row.state==="failed"||row.state==="limited"||row.state==="partial"?"#ffbb8c":undefined}}>
                    {row.state ? {pending:"傳送中",accepted:"LINE 通知服務已受理",failed:"傳送失敗，請確認群組",limited:"頻率過高，未發送",partial:"部分群組已受理"}[row.state] : "尚無紀錄"}
                    {row.at && <div><small>{new Date(row.at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false})}</small></div>}
                  </div>
                </div>
              )) ?? <p>尚未取得通知狀態</p>}
              <p><small>台灣時間，每 10 秒更新。已受理僅代表通知服務回覆成功，仍需值班人員確認及處理。</small></p>
              {lineStatus?.at && <small>舊版到店通知最近結果　{lineStatus.state==="delivered"?"已受理":lineStatus.state==="quota_exhausted"?"額度已用完":"未送達"}　{new Date(lineStatus.at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei"})}</small>}
              {lineStatus?.state === "quota_exhausted" && lineStatus.retryAfterSeconds > 0
                ? <small>為避免重複發送，暫停嘗試 {lineStatus.retryAfterSeconds} 秒。</small> : null}
            </section>
            <section id="pairing" style={card}>
              <h2>配對櫃檯 NUBO 裝置</h2>
              <p>僅在櫃檯平板本機按「配對這台裝置」。若使用管理電腦，請產生其他平板配對碼。客房裝置請到上方「客房 NUBO」選擇房號後產生配對碼。配對碼 10 分鐘有效。</p>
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
              <Wake201 />
              <div style={{display:"grid",gap:13,padding:16,border:"1px solid #456387",borderRadius:14,background:"#0b162b"}}>
                <div style={{display:"flex",gap:10,justifyContent:"space-between",alignItems:"center",flexWrap:"wrap"}}>
                  <strong>全館客房語音喚醒</strong>
                  <span style={{color:config.roomWakeEnabled?"#87f3d6":"#c2cfe2"}} data-wake-setting={config.roomWakeEnabled?"on":"off"}>
                    {config.roomWakeEnabled ? "已開啟 · "+wakeLabel(config.roomWakePhrase || "") : "已關閉"}
                  </span>
                </div>
                <small>套用至所有使用共用即時語音的已配對客房。櫃檯迎賓設定不受影響。</small>
                <label>客房喚醒詞
                  <select style={{...input,marginTop:6}} value={phrase} disabled={busy} onChange={e=>{setSelectedWake(e.target.value);setWakeNotice("");}}>
                    {choices.map(word=><option key={word} value={word}>{wakeLabel(word)}</option>)}
                  </select>
                </label>
                <button type="button" data-admin-wake-toggle style={{...button,fontWeight:700,background:config.roomWakeEnabled?"#633743":"#126559"}}
                  disabled={busy || (!config.roomWakeEnabled && !phrase)}
                  onClick={()=>void save(config.roomWakeEnabled ? {roomWakeEnabled:false} :
                    {roomWakeEnabled:true,roomWakePhrase:phrase,wakeWords:wakeOptions})}>
                  {config.roomWakeEnabled?"關閉語音喚醒":"開啟語音喚醒"}
                </button>
                <small>啟用後，客房麥克風在前景待命時只在本機比對指定詞，接通後才送出通話聲音。掛斷後恢復待命，播放 YouTube 時也可喚醒。切到背景即停止辨識。請確認已向住客清楚告知。</small>
                {wakeNotice && <span role="status" style={{color:"#ffe1a2"}}>{wakeNotice}</span>}
              </div>
              <label>無對話後待機秒數
                <input style={input} type="number" min={10} max={300} value={idle}
                  onChange={(event) => setIdle(Number(event.target.value))} />
              </label>
              <label>喚醒詞清單（用頓號或逗號分隔）
                <textarea style={input} rows={2} value={wakeWords}
                  onChange={(event) => {setWakeWords(event.target.value);setWakeNotice("");}} />
              </label>
              <small>建議使用「嗨 NUBO」。新增或更換後，請在上方選定一句，再按儲存。</small>
              <button type="button" style={button} disabled={busy || !phrase} onClick={() => void save({
                idleSeconds:idle,wakeWords:wakeOptions,roomWakePhrase:phrase,
              })}>儲存待機與喚醒詞</button>
              <details>
                <summary>客房裝置首次授權</summary>
                <p>每台裝置需已有麥克風權限。請在該裝置開啟這個後台頁面授權，再回到客房首頁。此處只檢查麥克風，隨即停止收音。</p>
                <button type="button" style={button} onClick={async()=>{
                  try {
                    const mic=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
                    mic.getTracks().forEach(track=>track.stop());
                    setMicNotice("本機已授權，檢查結束。");
                  } catch {setMicNotice("尚未授權，請檢查本機 App 及網站的麥克風權限。");}
                }}>授權本機麥克風</button>
                <p role="status">{micNotice}</p>
              </details>
            </section>
            <section id="web-voice" style={{ ...card, minWidth: 0, gridTemplateColumns: "minmax(0, 1fr)", scrollMarginTop: 10 }}>
              <h2 style={{ margin: 0 }}>語音與旋律設定</h2>
              <WebVoice />
            </section>
            <section id="voice" style={card}>
              <h2>客房備用聲線</h2>
              <p>停用 AinuboX1 Voice 1.2 或手動切換至備用聲線時，客房 X1 和網頁版都會使用這組設定。</p>
              {profile.engine === "openai" && <small>已配對且啟用的客房可直接通話，管理員登出後仍可使用。房客無需輸入授權碼。</small>}
              <label>語音核心
                <select style={input} value={profile.engine} onChange={(event) => {
                  const engine = event.target.value as NuboVoiceEngine;
                  setProfile({ ...profile, engine, voice: engine === "gemini" ? "Leda" : "shimmer" });
                }}>
                  <option value="gemini">AinuboX1 Voice 備用（Gemini Live）</option>
                  <option value="openai">AinuboX1 Voice 備用（OpenAI Realtime）</option>
                </select>
              </label>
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
            </section>
            <section id="tuning" style={card}>
              <h2>客房備用聲線微調</h2>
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
            </section>
            <a href="#admin-top" style={{ color: "#a6e5ff" }}>回到後台頂端 ↑</a>
          </>
        ) : <p>正在載入設定…</p>}
      </div>
    </main>
  );
}

"use client";

import { useEffect, useState, type FormEvent } from "react";
import { NuboAudioPrimeGuard } from "@/components/NuboAudioPrimeGuard";
import { NuboMultilingualRuntime } from "@/components/NuboMultilingualRuntime";
import { NuboSmartNoiseRuntime } from "@/components/NuboSmartNoiseRuntime";
import { OpenAIRealtimeVoiceConsoleFixed } from "@/components/OpenAIRealtimeVoiceConsoleFixed";
import { NUBO_OPENAI_VOICES, type OpenAIVoiceName } from "@/lib/nubo-voice-profile-base";
import styles from "./preview.module.css";

export function RealtimePreview() {
  const [voice, setVoice] = useState<OpenAIVoiceName>("shimmer");
  const [access, setAccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Keep the owner code in this page only. Never save a guest voice profile.
  useEffect(() => {
    const lock = () => setAccess("");
    window.addEventListener("pagehide", lock);
    return () => window.removeEventListener("pagehide", lock);
  }, []);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const field = event.currentTarget.elements.namedItem("access") as HTMLInputElement;
    const code = field.value.trim();
    field.value = "";
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(code) || /^sk-/i.test(code)) {
      setError("請貼上測試站的語音授權碼，請勿輸入 API 金鑰。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/realtime-token", {
        method: "HEAD", headers: { "X-Nubo-Voice-Access": code },
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
      });
      if (response.status === 204) setAccess(code);
      else setError(response.status === 401 ? "授權碼不符，請重新複製。" : "語音服務尚未就緒，請稍後再試。");
    } catch {
      setError("暫時無法連接測試站，請確認網路後再試。");
    } finally {
      setBusy(false);
    }
  }

  if (access) {
    return <main className="shell nubo-guest-shell nubo-concierge-shell">
      <div data-nubo-voice-settings="true" className={styles.bar}>
        <strong>試講中 · {NUBO_OPENAI_VOICES.find(item => item.id === voice)?.label}</strong>
        <button type="button" onClick={() => setAccess("")}>結束試講</button>
      </div>
      <NuboSmartNoiseRuntime />
      <NuboAudioPrimeGuard />
      <NuboMultilingualRuntime />
      <OpenAIRealtimeVoiceConsoleFixed
        previewAccess={access}
        profile={{ engine: "openai", voice, personality: "minimal" }}
      />
    </main>;
  }

  return <main data-nubo-voice-settings="true" className={styles.wrap}>
    <form className={styles.card} onSubmit={unlock} autoComplete="off">
      <div className={styles.eyebrow}>AINUBO　／　錦新館測試站</div>
      <h1>OpenAI 即時語音試講</h1>
      <p>僅在這個分頁試講，正式櫃檯維持原設定。</p>
      <label htmlFor="trial-voice">聲線</label>
      <select id="trial-voice" value={voice} disabled={busy} onChange={e => setVoice(e.target.value as OpenAIVoiceName)}>
        {NUBO_OPENAI_VOICES.map(v => <option key={v.id} value={v.id}>{v.label}（{v.genderLabel}）</option>)}
      </select>
      <label htmlFor="trial-owner">語音授權碼</label>
      <input id="trial-owner" name="access" required type="password" autoComplete="off"
        disabled={busy} placeholder="貼上 Railway 的語音授權碼" aria-describedby="trial-help" />
      <p id="trial-help" className={styles.hint}>請使用測試站的 NUBO_OPENAI_VOICE_ACCESS_CODE。請勿輸入 API 金鑰。</p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? "正在驗證…" : "授權並進入試講"}</button>
      <p className={styles.hint}>進入後點「點我說話」並允許使用麥克風。結束試講或重新整理後，請重新授權。</p>
    </form>
  </main>;
}

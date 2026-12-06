"use client";

import { useCallback, useEffect, useState } from "react";
import { showNuboOnCurrentDevice } from "@/lib/browser-nubo-tools";

type GmailStatus = {
  configured: boolean;
  connected: boolean;
  email: string | null;
  scopes: string[];
};

type ProviderStatus = {
  ready?: boolean;
  configuredCoreCount?: number;
  publicIdentity?: string;
  providers?: Array<{ configured?: boolean }>;
};

type YouTubeStatus = {
  configured: boolean;
  autoplayMode: boolean;
  playerUrl: string;
};

async function postAction(url: string, body: Record<string, unknown>) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "操作失敗");
  return result;
}

export function IntegrationCenter({ admin = false }: { admin?: boolean } = {}) {
  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [providers, setProviders] = useState<ProviderStatus | null>(null);
  const [youtube, setYouTube] = useState<YouTubeStatus | null>(null);
  const [message, setMessage] = useState("正在讀取整合狀態");

  const load = useCallback(async () => {
    const read = async (url: string) => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error();
      return response.json();
    };
    const results = await Promise.allSettled([
      read("/api/gmail/status").then(setGmail),
      read("/api/providers").then(setProviders),
      read("/api/youtube/status").then(setYouTube),
    ]);
    setMessage(results.some(r => r.status === "rejected")
      ? "部分整合狀態無法更新，請重新整理。" : "整合狀態已更新");
  }, []);

  useEffect(() => {
    void load();
    const listener = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "nubo-gmail-oauth") void load();
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [load]);

  const connectGmail = () => {
    const popup = window.open(
      "/api/google/oauth/start",
      "nubo-gmail-oauth",
      "width=620,height=760,noopener=no",
    );
    if (!popup) setMessage("瀏覽器阻擋了OAuth視窗，請允許彈出式視窗後再試一次");
  };

  const createSelfDraft = async () => {
    try {
      const result = await postAction("/api/gmail/draft", {
        to: "me",
        subject: "NUBO Gmail測試草稿",
        body: "這是NUBO建立的測試草稿，用來確認『我的Google信箱』收件者解析正常。",
      });
      setMessage(`已建立寄給${result.to ?? "你的Google信箱"}的Gmail測試草稿`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Gmail測試草稿失敗");
    }
  };

  const testYouTube = async () => {
    try {
      const result = await postAction("/api/youtube/open", {
        query: "relaxing hotel lobby music",
        service: "youtube_music",
      });
      setMessage(result.message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "YouTube測試失敗");
    }
  };

  const testFacebook = async () => {
    try {
      const result = await postAction("/api/system/open-website", { target: "facebook" });
      setMessage(`已開啟：${result.url}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "開啟Facebook失敗");
    }
  };

  const testNuboWake = async () => {
    try {
      const result = await showNuboOnCurrentDevice();
      setMessage(result.message ?? "已收到NUBO喚出指令");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "喚出NUBO網頁失敗");
    }
  };

  const testCalculator = async () => {
    try {
      const result = await postAction("/api/system/open-app", { app: "calculator" });
      setMessage(`已開啟${result.app}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "開啟計算機失敗");
    }
  };

  return (
    <section className="integration-center">
      <div className="integration-heading">
        <div>
          <div className="eyebrow">NUBO ACTIONS</div>
          <h2>工具與帳號整合</h2>
          <p>{message}</p>
        </div>
        <button className="secondary" onClick={() => void load()}>
          重新整理
        </button>
      </div>

      <div className="integration-grid">
        <article className="integration-card">
          <div className="integration-card-top">
            <strong>Gmail</strong>
            <span className={`badge ${gmail?.connected ? "active" : "paused"}`}>
              {!gmail ? "狀態未知" : gmail.connected ? "已連接" : gmail.configured ? "待授權" : "未設定"}
            </span>
          </div>
          <p>
            {gmail?.connected
              ? `帳號：${gmail.email ?? "Google帳號"}；可用「我的Google信箱」或 me 當收件者。`
              : "搜尋、讀信、摘要、草稿與兩階段確認寄送。"}
          </p>
          <button className="secondary" onClick={connectGmail} disabled={!gmail?.configured}>
            {gmail?.connected ? "重新授權Gmail" : "連接Gmail"}
          </button>
          <button className="secondary" onClick={() => void createSelfDraft()} disabled={!gmail?.connected}>
            建立 Gmail 測試草稿
          </button>
          {!gmail?.configured ? (
            <small>請先完成Google帳號整合設定。</small>
          ) : null}
        </article>

        <article className="integration-card">
          <div className="integration-card-top">
            <strong>YouTube／YouTube Music</strong>
            {admin ? <span className="badge">{!youtube ? "狀態未知" : youtube.configured ? "已設定" : "未設定"}</span> : (
            <span className={`badge ${youtube?.configured ? "active" : "paused"}`}>
              {youtube?.configured ? "可自動播放" : "待設定播放服務"}
            </span>
            )}
          </div>
          {admin ? <p>此處僅顯示服務設定，旅客權限請到「播放權限」調整。</p> : <>
          <p>
            NUBO會搜尋可播放影片，在播放器就緒後主動解除靜音、播放並自動重試。
          </p>
          <button
            className="secondary"
            onClick={() => void testYouTube()}
            disabled={!youtube?.configured}
          >
            測試自動播放
          </button>
          <small>
            {youtube?.autoplayMode
              ? "自動播放模式已啟用。"
              : "目前裝置可能需要第一次手動按播放。"}
          </small>
          </>}
        </article>

        <article className="integration-card">
          <div className="integration-card-top">
            <strong>網頁開啟</strong>
            <span className="badge active">可用</span>
          </div>
          <p>可開啟Facebook、Instagram、Google、Gmail、Maps、Calendar、NUBO、指定網址或搜尋關鍵字。</p>
          <button className="secondary" onClick={() => void testFacebook()}>
            測試開啟Facebook
          </button>
          <button className="secondary" onClick={() => void testNuboWake()}>
            測試喚出NUBO
          </button>
        </article>

        <article className="integration-card">
          <div className="integration-card-top">
            <strong>裝置工具</strong>
            <span className="badge active">安全白名單</span>
          </div>
          <p>可開啟計算機、記事本、小畫家、檔案總管、系統設定與時鐘。</p>
          <button className="secondary" onClick={() => void testCalculator()}>
            測試開啟計算機
          </button>
        </article>

        <article className="integration-card">
          <div className="integration-card-top">
            <strong>研究與分析</strong>
            <span className={`badge ${providers?.ready ? "active" : "paused"}`}>
              {providers?.ready ? "已啟用" : providers ? "未啟用" : "狀態未知"}
            </span>
          </div>
          <p>
            {providers?.ready
              ? "LEO開發的LLM語言模型已啟用，系統會依工作內容自動處理與備援。"
              : "目前無法確認研究服務可用。"}
          </p>
          <small>研究結果會附來源並保留於工作紀錄。</small>
        </article>

        <article className="integration-card">
          <div className="integration-card-top">
            <strong>自動寄送安全</strong>
            <span className="badge paused">預設草稿</span>
          </div>
          <p>即時寄信必須先預覽再確認；排程寄送只有白名單收件者可自動寄出。</p>
          <small>完成寄送權限與白名單設定後才會開放。</small>
        </article>
      </div>
    </section>
  );
}

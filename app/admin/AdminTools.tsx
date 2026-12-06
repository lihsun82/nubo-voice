"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import NuboGoogleHomePanel from "@/components/NuboGoogleHomePanel";
import styles from "./AdminTools.module.css";

const loading = () => <p role="status">正在載入工具…</p>;
const Tasks = dynamic(() => import("@/components/TaskCenter").then(m => m.TaskCenter), { loading });
const Agents = dynamic(() => import("@/components/AgentWorkCenter").then(m => m.AgentWorkCenter), { loading });
const Accounts = dynamic(() => import("@/components/IntegrationCenter").then(m => m.IntegrationCenter), { loading });
const Contacts = dynamic(() => import("@/components/EmailContactsPanel"), { loading });

const tools = {
  home: "Google Home", accounts: "帳號與工具", contacts: "Gmail 聯絡人",
  tasks: "任務追蹤", agents: "AI 交辦紀錄", research: "研究分析",
  radar: "旅館行情", notices: "系統通知",
};
type Tool = keyof typeof tools;
const pages = [
  ["每日簡報", "/briefing"], ["自動化", "/automations"], ["角色分工", "/agents"],
  ["活動紀錄", "/logs"], ["Google 日曆", "https://calendar.google.com/"],
  ["計算機", "/mobile-tools/calculator"], ["語音診斷", "/diagnostics"], ["旅客首頁", "/"],
];
const settings = [
  ["客房照片", "room-photos"], ["LINE 通知", "notifications"], ["平板配對", "pairing"],
  ["播放權限", "media"], ["待機與喚醒詞", "wake"], ["語音設定", "voice"], ["聲線微調", "tuning"],
];

function Arrow({ down = false }: { down?: boolean }) {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={down ? "M8 2v12m-5-5 5 5 5-5" : "M3 13 13 3M4 3h9v9"} />
  </svg>;
}

function Report({ tool }: { tool: "research" | "radar" | "notices" }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const research = tool === "research";

  async function request() {
    setBusy(true);
    setResult("");
    try {
      const response = research ? await fetch("/api/research/run", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim() }),
      }) : await fetch(tool === "radar" ? "/api/hotel-radar/report?zone=taichung" : "/api/v12/notifications",
        { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || data.ok === false) throw new Error();
      if (tool === "notices") {
        const notices: Array<{ time: string; title: string; message: string }> = data.notifications;
        setResult(notices.slice(0, 30).map(n => `${n.time}　${n.title}\n${n.message}`).join("\n\n") || "目前沒有通知。");
      } else {
        const text = research ? data.result : data.speechText;
        setResult(typeof text === "string" && text.trim() ? text : "目前沒有可顯示的資料。");
      }
    } catch {
      setResult(`無法取得${tools[tool]}，請稍後再試。`);
    } finally {
      setBusy(false);
    }
  }

  return <div className={styles.report}>
    <h2>{tools[tool]}</h2>
    {research && <>
      <label htmlFor="research-question">送出後會使用模型額度並儲存結果，請勿輸入房客個資。</label>
      <textarea id="research-question" rows={4} maxLength={5000} value={question} disabled={busy}
        onChange={event => setQuestion(event.target.value)} placeholder="輸入要研究的問題，至少 3 個字" />
    </>}
    <button type="button" onClick={request} disabled={busy || (research && question.trim().length < 3)}>
      {research ? "開始研究" : tool === "radar" ? "讀取台中行情快照" : "讀取最近 30 則通知"}
    </button>
    <div role="status">{busy ? "處理中…" : result}</div>
  </div>;
}

export default function AdminTools() {
  const [active, setActive] = useState<Tool>("home");
  const [opened, setOpened] = useState<Partial<Record<Tool, boolean>>>({});
  return (
    <div className={styles.hub}>
      <nav aria-label="後台工具" className={styles.grid}>
        {(Object.keys(tools) as Tool[]).map(key =>
          <button key={key} type="button" aria-pressed={key === active} aria-controls="admin-tool"
            onClick={() => { setActive(key); setOpened(prev => ({ ...prev, [key]: true })); }}>
            {tools[key]}
          </button>)}
      </nav>
      <div id="admin-tool" className={styles.content}>
        <div hidden={active !== "home"}>
          <NuboGoogleHomePanel />
          <a className={styles.standalone} href="/smart-home" target="_blank" rel="noopener noreferrer">
            另開 Google Home 控制頁 <Arrow />
          </a>
        </div>
        {active === "tasks" && <Tasks autoRun={false} />}
        {active === "agents" && <Agents />}
        {active === "accounts" && <Accounts admin />}
        {opened.contacts && <div hidden={active !== "contacts"}><Contacts /></div>}
        {(["research", "radar", "notices"] as const).map(key => opened[key] &&
          <div key={key} hidden={active !== key}><Report tool={key} /></div>)}
      </div>
      <nav aria-label="獨立工具" className={styles.links}>
        <h2>常用頁面 <small>另開視窗</small></h2>
        <div className={styles.grid}>
          {pages.map(([label, href]) =>
            <a key={href} href={href} target="_blank" rel="noopener noreferrer">{label}<Arrow /></a>)}
        </div>
      </nav>
      <nav aria-label="旅客平板設定" className={styles.links}>
        <h2>旅客平板與通知</h2>
        <div className={styles.grid}>
          {settings.map(([label, id]) => <a key={id} href={`#${id}`}>{label}<Arrow down /></a>)}
          <a href="/pair" target="_blank" rel="noopener noreferrer">輸入配對碼<Arrow /></a>
        </div>
      </nav>
    </div>
  );
}

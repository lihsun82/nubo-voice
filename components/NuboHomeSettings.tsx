"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { homeSetup } from "@/lib/nubo-home-setup";
import type { RemoteView } from "@/lib/home-remote";
import NuboHomeRemote from "./NuboHomeRemote";
import styles from "./NuboGoogleHomePanel.module.css";

type Inventory = {
  current: string;
  rooms: { room: string; structure: string; selectable: boolean }[];
  devices: { room: string; structure: string; device: string; controllable: boolean }[];
};
type LinkState = {
  remote?: RemoteView;
  phase: "idle" | "waiting" | "linked" | "scanned";
  id?: string; code?: string; remaining?: number; online?: boolean;
  scan?: Inventory; requested?: string | null;
};

export default function NuboHomeSettings() {
  const [link, setLink] = useState<LinkState>({ phase: "idle" });
  const [input, setInput] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const session = useRef<string | undefined>(undefined);
  const revision = useRef(0);
  const linked = useRef(false);
  const active = useRef(false);
  const area = useRef<HTMLDivElement>(null);
  const expires = useRef(0);
  const scan = link.scan;
  const selected = input ?? link.requested ?? scan?.current ?? "";
  const matched = !selected || scan?.rooms.some(r => r.room === selected && r.selectable);
  const shown = scan?.devices.filter(d => !selected || !matched || d.room === selected) ?? [];
  const paired = link.phase === "linked" || link.phase === "scanned";

  const update = useCallback(async (body?: Record<string, unknown>) => {
    if (active.current && !body) return;
    const seq = ++revision.current;
    if (body) { active.current = true; setBusy(true); setNotice(""); }
    try {
      const next: LinkState = await homeSetup(body);
      if (seq !== revision.current || !next.phase) return;
      if (session.current !== next.id || next.phase !== "waiting" || next.code) {
        setCode(next.code || "");
        setCopied(false);
      }
      if (body || (session.current && session.current !== next.id)) setInput(null);
      if (session.current && !next.id) setNotice(body?.action === "end" ? "已結束配對。" : "配對已到期，請重新取得設定碼。");
      if (body?.action === "select") setNotice("設定已送出，請在 X1 確認套用。");
      session.current = next.id;
      expires.current = Date.now() + (next.remaining || 0) * 1000;
      if (!body) linked.current = !!next.remote;
      setLink(old => body ? { ...next, remote: old.remote } : next);
      setError("");
    } catch (e) {
      if (seq !== revision.current) return;
      if (!body) { setCode(""); setLink({ phase: "idle" }); setInput(null); }
      setError(e instanceof Error ? e.message : "無法更新配對狀態。");
    } finally {
      if (body) { active.current = false; setBusy(false); }
    }
  }, []);

  useEffect(() => {
    void update();
    const refresh = () => {
      if (session.current && expires.current <= Date.now()) {
        setCode(""); setLink(prev => ({ phase: "idle", remote: prev.remote })); setInput(null);
      }
      if (document.visibilityState === "visible" && area.current?.getClientRects().length) void update();
    };
    const timer = window.setInterval(() => { if (session.current || linked.current) refresh(); }, 3000);
    document.addEventListener("visibilitychange", refresh);
    return () => { ++revision.current; window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [update]);

  async function copy() {
    try { await navigator.clipboard.writeText(code); setCopied(true); }
    catch { setError("請長按上方數字複製設定碼。"); }
  }

  const setup = <div className={styles.setup}>
    <div className={styles.line}>
      <h3>房間與裝置設定</h3>
      <span className={paired && link.online ? styles.ready : styles.pending}>
        {link.phase === "idle" ? "尚未配對" : link.phase === "waiting" ? "等待 X1 輸入" :
          !link.online ? "等待 X1 回到前景" : scan ? "已收到掃描結果" : "等待 X1 掃描"}
      </span>
    </div>

    <div className={styles.box}>
      <label className={styles.field}>預設房間
        {scan?.rooms.length ? <select value={selected} onChange={e => setInput(e.target.value)}>
          {!matched && !scan.rooms.some(r => r.room === selected) &&
            <option disabled value={selected}>請重新選擇房間</option>}
          <option value="">不綁定房間</option>
          {scan.rooms.map((r, i) => <option value={r.room} key={i} disabled={!r.selectable}>
            {r.structure} / {r.room}{r.selectable ? "" : "（名稱衝突）"}
          </option>)}
        </select> : <input placeholder="可先填房名，例如 207，或等掃描後選擇" maxLength={120} value={selected}
          onChange={e => setInput(e.target.value)} />}
      </label>
      {scan && !matched && <p role="alert">找不到唯一符合「{selected}」的房間，請從清單重選。</p>}
      {scan && <p>這台 X1 目前綁定　<strong>{scan.current || "未綁定"}</strong></p>}
      {link.requested != null && <p role="status">{scan && scan.current === link.requested ?
        `X1 已套用：${scan.current || "解除綁定"}` :
        `待 X1 確認：${link.requested || "解除綁定"}`}</p>}
      {!link.id ? <>
        <small>房名需與 Google Home 相同。留空也能配對。</small>
        <button type="button" disabled={busy} onClick={() => update({ action: "issue", room: selected.trim() })}>
          {selected.trim() ? "儲存房間並取得 X1 設定碼" : "取得 X1 設定碼"}
        </button>
      </> : <div className={styles.actions}>
        <button type="button" disabled={busy || (!!scan && !matched) || input === null}
          onClick={() => update({ action: "select", id: link.id, room: selected.trim() })}>
          {selected.trim() ? "傳送房間設定至 X1" : "要求解除綁定"}
        </button>
        <button className={styles.subtle} type="button" disabled={busy}
          onClick={() => update({ action: "end", id: link.id })}>結束配對</button>
      </div>}
    </div>

    {link.phase === "waiting" && <div className={styles.box}>
      {code && <div className={styles.line} role="status">
        <strong className={styles.digits}>{code}</strong>
        <button className={styles.subtle} type="button" onClick={copy}>{copied ? "已複製" : "複製設定碼"}</button>
      </div>}
      <p>請切換到 Android 桌面的 <b>AINUBO X1 App</b>，連點首頁底部版本號 5 次，輸入設定碼。連接 Google Home 後，點「啟用 Web App 控制」。</p>
      <small>設定碼 5 分鐘內限用一次。若未顯示，請重新產生。</small>
      <button className={styles.subtle} type="button" disabled={busy}
        onClick={() => update({ action: "issue", room: selected.trim() })}>重新產生設定碼</button>
    </div>}
    {paired && !scan && <p>請在 X1 點「連接 Google Home」完成授權，已授權可點「掃描房間與裝置」。</p>}
    {error && <p role="alert">{error}</p>}
    {notice && (!scan || link.requested !== scan.current) && <p role="status">{notice}</p>}

    <div className={styles.box}>
      <div className={styles.line}>
        <h3>裝置清單{scan ? `（${shown.length}）` : ""}</h3>
        <button type="button" className={styles.subtle} disabled={busy} onClick={() => update()}>更新狀態</button>
      </div>
      {!scan ? <p>首次授權與掃描須在 X1 App 完成。這裡會顯示掃描到的房間與裝置。</p> :
        !shown.length ? <p>目前沒有符合的裝置，請在 X1 重新掃描。</p> :
          shown.map((d, i) => <div className={styles.line} key={i}>
            <div><strong>{d.device}</strong><p>{d.structure} / {d.room || "未分房"}</p></div>
            <small>{d.controllable ? "等待啟用網頁控制" : "僅供查看"}</small>
          </div>)}
      {paired && <small>配對後 5 分鐘內同步。請在 X1 確認房間設定，在 X1 啟用網頁控制後，即可在這裡直接開關。</small>}
    </div>
  </div>;
  return <div ref={area} className={styles.setup}>
    {link.remote ? <>
      <NuboHomeRemote key={link.remote.id} remote={link.remote} refresh={() => update()} />
      <details>
        <summary>本機房間設定與配對</summary>
        {setup}
      </details>
    </> : <>
      <div className={styles.box}>
        <h3>Web App 控制</h3>
        <p>首次請取得設定碼，在固定平板的 X1 連接 Google Home，點「啟用 Web App 控制」。之後可在本頁直接選房、開關及重新掃描。</p>
      </div>
      {setup}
    </>}
  </div>;
}

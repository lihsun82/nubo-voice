"use client";
import { useState } from "react";
import { homeSetup } from "@/lib/nubo-home-setup";
import { targetCount, type HomeTarget, type RemoteView } from "@/lib/home-remote";
import styles from "./NuboGoogleHomePanel.module.css";

export default function NuboHomeRemote({ remote, refresh }: {
  remote: RemoteView; refresh: () => Promise<void>;
}) {
  const [filter, setFilter] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const rooms = new Map(remote.devices.filter(d => d.room.trim()).map(d => [
    JSON.stringify([d.structure, d.room]), { structure: d.structure, room: d.room, device: "" },
  ]));
  const room = rooms.get(filter);
  const shown = remote.devices.filter(d => !room || (d.structure === room.structure && d.room === room.room));
  const ready = remote.online && !remote.busy && !pending;
  async function send(op: "scan" | "on" | "off" | "revoke", target?: HomeTarget) {
    if (pending) return;
    const label = target && [target.structure, target.room || "未分房", target.device || "整間可用裝置"].join(" / ");
    if (target && !window.confirm(`確定要${op === "on" ? "開啟" : "關閉"}「${label}」嗎？`)) return;
    if (op === "revoke" && !window.confirm("解除這台 X1 的網頁控制？再次啟用需重新配對。")) return;
    setPending(true); setError(""); setResult("");
    try {
      const data = await homeSetup(op === "revoke" ? { action: "revoke", id: remote.id } :
        { action: "remote", id: remote.id, version: remote.version, op, target });
      if (!data.ok && !data.revoked) throw new Error(data.message || "未收到控制結果，請確認現場狀態。");
      setResult((label ? label + "　" : "") + (data.message || "已解除。"));
    } catch (e) {
      setError(e instanceof Error && e.name === "Error" ? e.message : "未收到回報，請確認裝置狀態。指令不會重送。");
    } finally { await refresh(); setPending(false); }
  }
  function controls(target: HomeTarget, whole = false) {
    return <div className={styles.actions}>
      {(["on", "off"] as const).map(op => <button type="button" key={op}
        className={op === "off" ? styles.subtle : undefined}
        disabled={!ready || !targetCount(remote.devices, target, op)}
        onClick={() => send(op, { structure: target.structure, room: target.room, device: target.device })}>
        {op === "on" ? "開啟" : "關閉"}{whole && "整間裝置"}
      </button>)}
    </div>;
  }
  return <div className={styles.setup}>
    <div className={styles.line}>
      <h3>Web App 控制</h3>
      <span className={remote.online ? styles.ready : styles.pending}>
        {remote.online ? "X1 已連線" : "X1 離線"}
      </span>
    </div>
    {!remote.online && <p>請保持已配對的 X1 在前景連網。離線期間不會送出或保留指令。</p>}
    {remote.failed && <p role="alert">無法讀取裝置，請檢查 X1 的 Google Home 授權。</p>}
    <div className={styles.box}>
      <label className={styles.field}>選擇房間
        <select value={room ? filter : ""} onChange={e => { setFilter(e.target.value); setResult(""); setError(""); }}>
          <option value="">全部房間</option>
          {Array.from(rooms, ([key, r]) => <option value={key} key={key}>{r.structure} / {r.room}</option>)}
        </select>
      </label>
      {room && controls(room, true)}
      <button type="button" className={styles.subtle} disabled={!ready} onClick={() => send("scan")}>重新掃描裝置</button>
    </div>
    {(pending || remote.busy) ? <p role="status">等待 X1 回報…</p> :
      error ? <p role="alert">{error}</p> : result ? <p role="status">{result}</p> : null}
    <div className={styles.box}>
      <h3>裝置清單（{shown.length}）</h3>
      {!shown.length && <p>目前沒有裝置，連線後請重新掃描。</p>}
      {shown.map((d,i) => <div className={styles.line} key={i}>
        <div><strong>{d.device}</strong><p>{d.structure} / {d.room || "未分房"}</p></div>
        {d.on || d.off ? controls(d) : <small>僅供查看或名稱重複</small>}
      </div>)}
    </div>
    <div className={styles.line}>
      <button className={styles.subtle} type="button" disabled={pending} onClick={() => refresh()}>更新連線狀態</button>
      <button className={styles.subtle} type="button" disabled={pending} onClick={() => send("revoke")}>解除網頁控制</button>
    </div>
  </div>;
}

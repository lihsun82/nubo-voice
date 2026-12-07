"use client";

import { useEffect, useState } from "react";
import {
  connectGoogleHome, controlGoogleHome, getDefaultGoogleHomeRoom,
  getGoogleHomeBridgeStatus, listGoogleHomeDevices, setDefaultGoogleHomeRoom,
  type GoogleHomeDevice, type GoogleHomePayload, type GoogleHomeRoom,
} from "@/lib/google-home-native";
import styles from "./NuboGoogleHomePanel.module.css";

// Android matches names in both directions across homes. Do not send an
// ambiguous request (e.g. "101" also matching "1101") from the dashboard.
function matches(actual: string, target: string) {
  const a = actual.trim().toLowerCase();
  const b = target.trim().toLowerCase();
  return a.includes(b) || b.includes(a);
}

export default function NuboGoogleHomePanel() {
  const [status, setStatus] = useState<GoogleHomePayload>();
  const [scan, setScan] = useState<GoogleHomePayload>();
  const [room, setRoom] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const native = status?.mode === "native";
  const ready = Boolean(status?.available && status.enabled && status.ok !== false);
  const rooms = scan?.rooms ?? [];
  const devices = scan?.devices ?? [];
  const visible = devices.filter(d => !room || d.room === room);
  const bound = rooms.some(r => r.room === room && room.trim());
  const hasControllableRoom = (target: GoogleHomeRoom) => devices.some(d => d.controllable &&
    d.structureId === target.structureId && d.roomId === target.roomId);
  const controllableRooms = rooms.filter(hasControllableRoom);
  const selectable = (name: string) => Boolean(name.trim()) &&
    controllableRooms.filter(r => matches(r.room, name)).length === 1;
  const roomSafe = bound && selectable(room);

  function bind(next: string) {
    if (next && !selectable(next)) {
      setMessage("這個房間沒有可控制的燈具，請選擇清單中可用的房間。");
      return;
    }
    try {
      setDefaultGoogleHomeRoom(next);
      if (getDefaultGoogleHomeRoom() !== next) throw new Error();
    } catch {
      setMessage("本機無法儲存，請檢查 X1 儲存權限後重試。");
      return;
    }
    setRoom(next);
    setMessage(next ? `本機已綁定 ${next}。` : "已解除本機綁定。");
  }

  useEffect(() => {
    let active = true;
    let revision = 0;
    async function detect() {
      const current = ++revision;
      try {
        const value = await getGoogleHomeBridgeStatus();
        if (!active || current !== revision) return;
        setStatus(value);
        if (value.mode === "native") setRoom(getDefaultGoogleHomeRoom());
      } catch {
        if (active && current === revision) setMessage("無法讀取 Google Home 狀態，請重新檢查。");
      } finally {
        if (active && current === revision) setBusy(false);
      }
    }
    void detect();
    window.addEventListener("nubo-native-ready", detect, { once: true });
    return () => { active = false; window.removeEventListener("nubo-native-ready", detect); };
  }, []);

  async function run(label: string, action: () => Promise<string>) {
    setBusy(true);
    setMessage(label);
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "操作失敗，請再試一次。");
    } finally {
      setBusy(false);
    }
  }

  function refresh() {
    void run("正在檢查連線…", async () => {
      setScan(undefined);
      setStatus(undefined);
      const value = await getGoogleHomeBridgeStatus();
      setStatus(value);
      setRoom(value.mode === "native" ? getDefaultGoogleHomeRoom() : "");
      return "";
    });
  }

  async function scanDevices() {
    setScan(undefined);
    const result = await listGoogleHomeDevices();
    setScan(result);
    const savedRoom = getDefaultGoogleHomeRoom();
    setRoom(savedRoom);
    if (!result.rooms?.length && !result.devices?.length) {
      return "未找到房間或裝置。請確認 Google Home 帳號與已授權的住家。";
    }
    if (savedRoom && !result.devices?.some(device => device.controllable && device.room === savedRoom)) {
      return `「${savedRoom}」沒有可控制的燈具，請重新選擇預設房間。`;
    }
    return result.message || `找到 ${result.rooms?.length ?? 0} 個房間、${result.devices?.length ?? 0} 個裝置。`;
  }

  function authorize() {
    void run("請在 Android 畫面完成 Google Home 授權…", async () => {
      setScan(undefined);
      await connectGoogleHome();
      setMessage("授權完成，正在掃描房間與裝置…");
      try {
        return await scanDevices();
      } catch (error) {
        return "授權完成，掃描失敗。請重試掃描。" + (error instanceof Error ? error.message : "");
      }
    });
  }

  function discover() {
    void run("正在讀取房間與裝置…", scanDevices);
  }

  function control(action: "on" | "off", device?: GoogleHomeDevice) {
    const target = device ? [device.room, device.device].filter(Boolean).join(" / ") :
      native ? room + " 的所有開關裝置" : "預設智慧燈";
    const verb = action === "on" ? "開啟" : "關閉";
    if (!window.confirm(`確定要${verb}「${target}」嗎？`)) return;
    void run(`正在${verb}${target}…`, async () => {
      const result = await controlGoogleHome({
        action, room: native ? (device?.room ?? room) : "", device: device?.device,
      });
      if (!native) return result.message || "已送出指令，請確認燈光狀態。";
      const failed = result.failures?.length ?? 0;
      return [result.message || "已送出指令", result.controlled != null && `成功 ${result.controlled} 個`,
        failed > 0 && `失敗 ${failed} 個`].filter(Boolean).join("，");
    });
  }

  function switches(device?: GoogleHomeDevice) {
    const unique = device ? Boolean(device.device.trim()) && devices.filter(d =>
      d.controllable && (!device.room || matches(d.room, device.room)) &&
      matches(d.device, device.device)).length === 1 : roomSafe;
    return <div className={styles.actions}>
      {(["on", "off"] as const).map(action => {
        const supports = (d: GoogleHomeDevice) => d.controllable &&
          (action === "on" ? d.onSupported : d.offSupported) !== false;
        return <button key={action} type="button"
          disabled={busy || !ready || (native && (!unique || !(device ? supports(device) : visible.some(supports))))}
          onClick={() => control(action, device)}>
          {action === "on" ? "開啟" : "關閉"}{device ? "" : native ? "整間裝置" : "智慧燈"}
        </button>;
      })}
      {native && !unique && (device || bound) ? <small>名稱有歧義，請先在 Google Home 更名。</small> : null}
    </div>;
  }

  return (
    <section className={styles.panel} aria-label="Google Home 智慧家庭">
      <div className={styles.line}>
        <h2>Google Home 設定</h2>
        <span className={ready ? styles.ready : styles.pending}>
          {!status ? busy ? "檢查中" : "讀取失敗" : native ? ready ? "X1 原生控制" : "X1 模組無法使用" :
            ready ? "網頁橋接已設定" : "瀏覽器模式"}
        </span>
      </div>
      {native && ready && <p>首次使用請連接 Google Home，授權後會自動掃描。已授權可直接掃描。預設房間只儲存在這台裝置。</p>}
      {!native && ready && <h3>網頁智慧燈</h3>}
      <div className={styles.actions}>
        {native && ready && <>
          <button type="button" disabled={busy} onClick={authorize}>連接 Google Home</button>
          <button type="button" disabled={busy} onClick={discover}>掃描房間與裝置</button>
        </>}
        {!native && ready && switches()}
        {(native || ready || !status) && <button type="button" disabled={busy} onClick={refresh}>重新檢查</button>}
      </div>
      <p role="status">{message || status?.error || (native || ready ? status?.message : "") ||
        (native && !ready ? "無法啟用原生模組，請確認 X1 版本。" : "")}</p>
      {native && ready && <>
        <div className={styles.line}>
          <label>預設房間
            <select value={bound ? room : ""} disabled={busy || (!rooms.length && !room)}
              onChange={event => bind(event.target.value)}>
              <option value="">請選擇有燈具的房間</option>
              {rooms.map(r => <option key={r.structureId + ":" + r.roomId} value={r.room}
                disabled={!hasControllableRoom(r) || !selectable(r.room)}>
                {r.structure} / {r.room}
              </option>)}
            </select>
          </label>
          {switches()}
        </div>
        {room && !roomSafe && <div className={styles.line}>
          <small>「{room}」目前沒有可控制的燈具，請重新選擇。</small>
          <button type="button" disabled={busy} onClick={() => bind("")}>解除綁定</button>
        </div>}
        {scan && <h3>裝置清單（{visible.length}）</h3>}
        {visible.map(d => <div className={styles.line} key={d.structureId + ":" + d.deviceId}>
          <div><strong>{d.device}</strong><p>{d.structure} / {d.room || "未分房"}</p></div>
          {d.controllable ? switches(d) : <small>僅供查看</small>}
        </div>)}
      </>}
      {ready && <small>語音範例　「NUBO，開燈」或「NUBO，關燈」</small>}
    </section>
  );
}

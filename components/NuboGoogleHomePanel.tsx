"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  connectGoogleHome, controlGoogleHome, getDefaultGoogleHomeRoom,
  getGoogleHomeBridgeStatus, readGoogleHomeAccess, setDefaultGoogleHomeRoom,
  type GoogleHomeAccess, type GoogleHomeDevice, type GoogleHomePayload, type GoogleHomeRoom,
} from "@/lib/google-home-native";
import styles from "./NuboGoogleHomePanel.module.css";

// Android matches names in both directions across homes. Do not send an
// ambiguous request (e.g. "101" also matching "1101") from the dashboard.
function matches(actual: string, target: string) {
  const a = actual.trim().toLowerCase();
  const b = target.trim().toLowerCase();
  return a.includes(b) || b.includes(a);
}

const accessLabels = {
  connected: "X1 已連線",
  permission: "需要授權",
  empty: "未找到裝置",
  unavailable: "暫時無法讀取",
};

export default function NuboGoogleHomePanel() {
  const [status, setStatus] = useState<GoogleHomePayload>();
  const [access, setAccess] = useState<GoogleHomeAccess>();
  const [room, setRoom] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const running = useRef(false);
  const mounted = useRef(false);
  const scan = access?.state === "connected" ? access.scan : undefined;
  const native = status?.mode === "native";
  const ready = Boolean(status?.available && status.enabled && status.ok !== false);
  const showSetup = access?.state === "permission" || (access?.state === "empty" && !room);
  function connectionLabel() {
    if (!status) return busy ? "檢查中" : "讀取失敗";
    if (!native) return ready ? "網頁橋接已設定" : "瀏覽器模式";
    if (!ready) return "X1 模組無法使用";
    return access ? accessLabels[access.state] : "檢查中";
  }
  const rooms = scan?.rooms ?? [];
  const devices = scan?.devices ?? [];
  const hasControllableRoom = (target: GoogleHomeRoom) => devices.some(d => d.controllable &&
    d.structureId === target.structureId && d.roomId === target.roomId);
  const controllableRooms = rooms.filter(hasControllableRoom);
  // X1's native substring match also matches a blank device room to any room.
  const hasUnassignedSwitch = devices.some(d => d.controllable && !d.room.trim());
  const selectable = (name: string) => Boolean(name.trim()) && !hasUnassignedSwitch &&
    controllableRooms.filter(r => matches(r.room, name)).length === 1;
  const bound = controllableRooms.find(r => r.room === room && selectable(room));
  const visible = devices.filter(d => !room ||
    (bound && d.structureId === bound.structureId && d.roomId === bound.roomId));
  const key = (r: GoogleHomeRoom) => JSON.stringify([r.structureId, r.roomId]);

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

  const run = useCallback(async (label: string, action: () => Promise<string>) => {
    // Android can report foreground, visibility and readiness together, also
    // while returning from the consent UI. Never overlap the native requests.
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage(label);
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "操作失敗，請再試一次。");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  const refresh = useCallback((authorize = false) => {
    void run(authorize ? "請在 Android 畫面完成 Google Home 授權…" : "正在讀取 Google Home 房間與裝置…", async () => {
      const value = await getGoogleHomeBridgeStatus();
      if (!mounted.current) return "";
      setStatus(value);
      if (value.mode !== "native" || !value.available || !value.enabled || value.ok === false) {
        setAccess(undefined);
        return value.error || value.message || "無法啟用原生模組，請確認 X1 版本。";
      }
      let notice = "";
      if (authorize) {
        try {
          await connectGoogleHome();
        } catch (error) {
          // Cancelling an account change need not invalidate the old grant.
          notice = error instanceof Error ? error.message : "未完成 Google Home 授權。";
          if (/^CANCEL+ED$/i.test(notice)) notice = "已取消 Google Home 授權操作。";
        }
        if (!mounted.current) return "";
        setMessage("正在確認可用的房間與裝置…");
      }
      let result = await readGoogleHomeAccess();
      // Cold starts may report an empty Home inventory before sync finishes.
      if (mounted.current && result.state === "empty") {
        await new Promise(resolve => window.setTimeout(resolve, 900));
        if (mounted.current) result = await readGoogleHomeAccess();
      }
      if (!mounted.current) return "";
      setAccess(result);
      try {
        setRoom(getDefaultGoogleHomeRoom());
      } catch {
        return "無法讀取本機房間設定，請檢查 X1 儲存權限。";
      }
      return notice;
    });
  }, [run]);

  useEffect(() => {
    mounted.current = true;
    const resume = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    refresh();
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", restore);
    window.addEventListener("nubo:native-foreground", resume);
    window.addEventListener("nubo-native-ready", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      mounted.current = false;
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("nubo:native-foreground", resume);
      window.removeEventListener("nubo-native-ready", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refresh]);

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
      matches(d.device, device.device)).length === 1 : Boolean(bound);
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
        <span className={ready && (!native || scan) ? styles.ready : styles.pending}>
          {connectionLabel()}
        </span>
      </div>
      {native && ready && scan && <p>已沿用 Google Home 授權。找到 {rooms.length} 個房間、{devices.length} 個裝置。</p>}
      {native && ready && access && access.state !== "connected" && !busy && <p>
        {access.state === "empty" && room ? "尚未讀到裝置，請稍後重新檢查或確認 Google Home 的住家設定。" : access.message}
      </p>}
      {native && room && !scan && <small>已保留預設房間「{room}」。</small>}
      {!native && ready && <h3>網頁智慧燈</h3>}
      <div className={styles.actions}>
        {native && ready && showSetup &&
          <button type="button" disabled={busy} onClick={() => refresh(true)}>連接 Google Home</button>}
        {!native && ready && switches()}
        <button type="button" disabled={busy} onClick={() => refresh()}>{scan ? "重新掃描裝置" : "重新檢查"}</button>
      </div>
      <p role="status">{message}</p>
      {native && ready && scan && <>
        {hasUnassignedSwitch && <p>有可控制的裝置未分房，為避免誤控，請先在 Google Home 將裝置分配到房間。</p>}
        <div className={styles.line}>
          <label>預設房間
            <select value={bound ? key(bound) : ""} disabled={busy || !rooms.length}
              onChange={event => {
                const target = controllableRooms.find(r => key(r) === event.target.value);
                if (target) bind(target.room);
              }}>
              <option value="" disabled>請選擇有燈具的房間</option>
              {rooms.map(r => <option key={key(r)} value={key(r)}
                disabled={!hasControllableRoom(r) || !selectable(r.room)}>
                {r.structure} / {r.room}
              </option>)}
            </select>
          </label>
          {switches()}
        </div>
        {room && <div className={styles.line}>
          <small>{bound ? "這台 X1 重開後會沿用這個房間。" : `「${room}」目前無法對應到唯一可控的房間，請檢查裝置或重新選擇。`}</small>
          <button type="button" disabled={busy} onClick={() => bind("")}>解除房間綁定</button>
        </div>}
        <h3>裝置清單（{visible.length}）</h3>
        {visible.map(d => <div className={styles.line} key={d.structureId + ":" + d.deviceId}>
          <div><strong>{d.device}</strong><p>{d.structure} / {d.room || "未分房"}</p></div>
          {d.controllable ? switches(d) : <small>僅供查看</small>}
        </div>)}
      </>}
      {ready && (!native || bound) && <small>語音範例　「NUBO，開燈」或「NUBO，關燈」</small>}
      {native && ready && access && !showSetup && <details>
        <summary>帳號與住家設定</summary>
        <p>只有更換帳號或調整住家權限時，才需要重新開啟 Google 授權畫面。</p>
        <button type="button" disabled={busy} onClick={() => refresh(true)}>更換帳號或住家</button>
      </details>}
    </section>
  );
}

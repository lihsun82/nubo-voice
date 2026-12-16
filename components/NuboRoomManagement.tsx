"use client";

import { useEffect, useState } from "react";
import type { NuboRoomProfile } from "@/lib/nubo-room-profiles";
import styles from "./NuboGoogleHomePanel.module.css";

type Draft = Omit<NuboRoomProfile, "revision" | "updatedAt">;
type RoomDeviceStatus = {
  deviceKey: string;
  roomNumber: string;
  lastSeenAt: string;
  nativeVersion: string;
  info?:{brand?:string;model?:string};
  runtimeVersion: string;
  avatar?: "orb" | "webgl" | "canvas" | "loading" | "retry" | "pending";
  online: boolean;
};
const blank = (roomNumber = ""): Draft => ({
  roomNumber, assistantName: roomNumber ? `${roomNumber}房 NUBO 語音小姐` : "NUBO 語音小姐",
  enabled: true, musicEnabled: true, weatherEnabled: true, lightEnabled: false,
  weatherLocation: "台中市北區", lightProvider: "auto", lightRoom: roomNumber, lightDevice: "",
});

export default function NuboRoomManagement() {
  const [rooms, setRooms] = useState<NuboRoomProfile[]>([]);
  const [draft, setDraft] = useState<Draft>(blank());
  const [editing, setEditing] = useState("");
  const [pairCode, setPairCode] = useState("");
  const [devices, setDevices] = useState<RoomDeviceStatus[]>([]);
  const [bridge, setBridge] = useState<{ available?: boolean; provider?: string; message?: string }>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [native, setNative] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);

  async function load() {
    const [roomResponse, bridgeResponse] = await Promise.all([
      fetch("/api/admin/rooms", { cache: "no-store" }),
      fetch("/api/smart-home/light", { cache: "no-store" }),
    ]);
    if (!roomResponse.ok) throw new Error("無法讀取客房設定");
    const roomData = await roomResponse.json();
    setRooms(roomData.rooms);
    setDevices(Array.isArray(roomData.devices) ? roomData.devices : []);
    setCloudReady(true);
    if (bridgeResponse.ok) setBridge(await bridgeResponse.json());
  }

  useEffect(() => {
    let active = true;
    const detectNative = () => active && setNative("NuboNative" in window);
    const refresh = () => void load().catch(error => {
      setCloudReady(false);
      setMessage(error instanceof Error ? error.message : "讀取失敗");
    });
    detectNative();
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("nubo-native-ready", detectNative);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("nubo-native-ready", detectNative);
    };
  }, []);

  function roomDevice(roomNumber: string) {
    return devices.find(device => device.roomNumber === roomNumber && device.online)
      || devices.find(device => device.roomNumber === roomNumber);
  }

  function deviceLabel(device?: RoomDeviceStatus) {
    if (!device) return "尚未偵測到房內 X1";
    const label = device.nativeVersion.startsWith("NUBO-") ? "X1" : "Web 裝置";
    const hardware = [device.info?.brand,device.info?.model].filter(Boolean).join(" ");
    const display = device.avatar === "webgl" ? "V5 人形已載入"
      : device.avatar === "canvas" ? "V5 人形已載入（相容模式）"
      : device.avatar === "orb" ? "科技球體"
      : device.avatar === "retry" ? "人形載入失敗，重試中"
      : device.avatar === "loading" ? "人形載入中" : "尚未回報畫面";
    if (device.online) return `${label} 已連線 · ${hardware ? hardware+" · " : ""}${device.nativeVersion} · ${display}`;
    const last = new Date(device.lastSeenAt);
    return `${label} 離線 · ${hardware ? hardware+" · " : ""}最後上線 ${Number.isFinite(last.getTime()) ? last.toLocaleString("zh-TW", { hour12: false }) : "時間未知"}`;
  }

  function edit(room?: NuboRoomProfile) {
    setPairCode(""); setMessage("");
    setEditing(room?.roomNumber ?? "");
    setDraft(room ? {
      roomNumber: room.roomNumber, assistantName: room.assistantName, enabled: room.enabled,
      musicEnabled: room.musicEnabled, weatherEnabled: room.weatherEnabled, lightEnabled: room.lightEnabled,
      weatherLocation: room.weatherLocation, lightProvider: room.lightProvider,
      lightRoom: room.lightRoom, lightDevice: room.lightDevice,
    } : blank());
  }

  async function save() {
    setBusy(true); setMessage(""); setPairCode("");
    try {
      const response = await fetch("/api/admin/rooms", {
        method: "PUT", headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(draft),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "儲存失敗");
      await load(); edit(data);
      setMessage(`${data.roomNumber} 房設定已儲存。`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "儲存失敗"); }
    finally { setBusy(false); }
  }

  async function pair(roomNumber: string) {
    setBusy(true); setMessage(""); setPairCode("");
    try {
      const response = await fetch("/api/admin/pairing", {
        method: "POST", headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify({ room: roomNumber }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "無法產生配對碼");
      setPairCode(data.code);
      setMessage(`請在 ${roomNumber} 房的 NUBO 裝置開啟 /pair，輸入下方 10 位數配對碼。`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "配對失敗"); }
    finally { setBusy(false); }
  }

  return <section className={styles.panel} aria-label="客房 NUBO 管理">
    <div className={styles.line}>
      <div><h2>客房 NUBO</h2><p>櫃檯 NUBO 維持原設定。以下設定只套用到指定房號的裝置。</p></div>
      <button type="button" onClick={() => edit()}>新增房間</button>
    </div>
    <div className={styles.box}>
      <div className={styles.line}>
        <h3>NUBO 雲端後端</h3>
        <span className={cloudReady ? styles.ready : styles.pending}>{cloudReady ? "已連線" : "檢查中"}</span>
      </div>
      <p>{cloudReady ? "房間設定、語音功能與版本同步正常。" : "正在確認雲端連線。"}</p>
    </div>
    <div className={styles.box}>
      <div className={styles.line}>
        <h3>房內 Google Home</h3>
        <span className={native ? styles.ready : styles.pending}>{native ? "X1 原生介面可用" : "由房內 X1 控制"}</span>
      </div>
      <p>每間房的燈光由該房 AINUBO X1 App 直接連接 Google Home，不需要 Web 後台再連一次。</p>
      {native ? <button type="button" onClick={() => window.location.assign("/smart-home")}>開啟這台 X1 的 Google Home 設定</button> :
        <small>請在房內 X1 首頁連點底部版本 5 次，即可授權、掃描及測試該房燈光。</small>}
    </div>
    <div className={styles.box}>
      <div className={styles.line}>
        <h3>雲端燈光備援（選用）</h3>
        <span className={bridge.available ? styles.ready : styles.pending}>{bridge.available ? `已設定 ${bridge.provider}` : "未設定（不影響 X1）"}</span>
      </div>
      <p>{bridge.available ? bridge.message : "只有不用 X1 App 控燈時，才需要設定 Home Assistant、Tapo Cloud、自訂 URL 或 IFTTT。"}</p>
    </div>
    {!!rooms.length && <div className={styles.box}>
      <h3>已編制房間（{rooms.length}）</h3>
      {rooms.map(room => { const device = roomDevice(room.roomNumber); return <div className={styles.line} key={room.roomNumber}>
        <div><strong>{room.roomNumber}　{room.assistantName}</strong><p>
          {room.enabled ? "啟用" : "停用"} · 音樂 {room.musicEnabled ? "開" : "關"} · 天氣 {room.weatherEnabled ? "開" : "關"} · 燈光 {room.lightEnabled ? "開" : "關"}
        </p><small className={device?.online ? styles.onlineText : undefined}>{deviceLabel(device)}</small></div>
        <button className={styles.subtle} type="button" onClick={() => edit(room)}>設定</button>
      </div>; })}
    </div>}
    <div className={styles.box}>
      <h3>{editing ? `編輯 ${editing} 房` : "新增房間"}</h3>
      <label className={styles.field}>房號
        <input value={draft.roomNumber} disabled={!!editing} maxLength={20} placeholder="例如 201"
          onChange={event => { const room = event.target.value.replace(/[^0-9A-Za-z_-]/g, ""); setDraft(old => ({ ...old, roomNumber: room, lightRoom: old.lightRoom || room, assistantName: old.roomNumber ? old.assistantName : `${room}房 NUBO 語音小姐` })); }} />
      </label>
      <label className={styles.field}>房內助理名稱
        <input value={draft.assistantName} maxLength={60} onChange={event => setDraft(old => ({ ...old, assistantName: event.target.value }))} />
      </label>
      <label><input type="checkbox" checked={draft.enabled} onChange={event => setDraft(old => ({ ...old, enabled: event.target.checked }))} /> 啟用這間房的 NUBO</label>
      <label><input type="checkbox" checked={draft.musicEnabled} onChange={event => setDraft(old => ({ ...old, musicEnabled: event.target.checked }))} /> 可播放 YouTube 音樂</label>
      <label><input type="checkbox" checked={draft.weatherEnabled} onChange={event => setDraft(old => ({ ...old, weatherEnabled: event.target.checked }))} /> 可詢問天氣</label>
      {draft.weatherEnabled && <label className={styles.field}>預設天氣地點
        <input value={draft.weatherLocation} maxLength={80} onChange={event => setDraft(old => ({ ...old, weatherLocation: event.target.value }))} />
      </label>}
      <label><input type="checkbox" checked={draft.lightEnabled} onChange={event => setDraft(old => ({ ...old, lightEnabled: event.target.checked }))} /> 可語音開關房內燈光</label>
      {draft.lightEnabled && <>
        <label className={styles.field}>燈光控制來源
          <select value={draft.lightProvider} onChange={event => setDraft(old => ({ ...old, lightProvider: event.target.value as Draft["lightProvider"] }))}>
            <option value="auto">使用後端可用來源</option><option value="home-assistant">Home Assistant</option>
            <option value="tapo-cloud">Tapo Cloud</option><option value="custom-url">自訂控制 URL</option><option value="ifttt">IFTTT</option>
          </select>
        </label>
        <label className={styles.field}>燈光房間名稱
          <input value={draft.lightRoom} maxLength={80} onChange={event => setDraft(old => ({ ...old, lightRoom: event.target.value }))} />
        </label>
        <label className={styles.field}>裝置名稱或 Home Assistant entity_id
          <input value={draft.lightDevice} maxLength={120} placeholder="例如 201主燈 或 light.room_201"
            onChange={event => setDraft(old => ({ ...old, lightDevice: event.target.value }))} />
        </label>
      </>}
      <div className={styles.actions}>
        <button type="button" disabled={busy || !draft.roomNumber || !draft.assistantName.trim() ||
          (draft.lightEnabled && (!draft.lightRoom.trim() || !draft.lightDevice.trim()))} onClick={() => void save()}>儲存房間設定</button>
        {editing && <button className={styles.subtle} type="button" disabled={busy} onClick={() => void pair(editing)}>產生房間裝置配對碼</button>}
      </div>
      {pairCode && <strong className={styles.digits}>配對碼　{pairCode}</strong>}
      {message && <p role="status">{message}</p>}
    </div>
  </section>;
}

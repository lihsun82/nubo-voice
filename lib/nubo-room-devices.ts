import {sourceKey,savedHardware,updateHardware,hardwareList} from "./nubo-usage-store";
import type { DeviceInfo } from "./nubo-device-info";
import { phases, type Origin } from "./nubo-usage";

const WRITE_INTERVAL_MS = 5_000;
const ONLINE_MS = 20_000;
const lastWrites = new Map<string, number>();


type SavedRoomDevice = {
  roomNumber: string;
  lastSeenAt: string;
  info?:DeviceInfo;
  phase?:string;
  role?:Origin;
  nativeVersion: string;
  runtimeVersion: string;
  wakePanel?: "ready" | "pending" | "disabled";
  youtubePanel?: "ready" | "pending" | "disabled";
  instant?: boolean;
  avatar?: "orb" | "webgl" | "canvas" | "loading" | "retry" | "pending";
};

export type NuboRoomDeviceStatus = SavedRoomDevice & {
  deviceKey: string;
  online: boolean;
};

function nativeVersion(userAgent: string) {
  const x1 = userAgent.match(/\bNUBO-(?:V\d+\/[^\s;)]+|Android\/[^\s;)]+|Stable\/[^\s;)]+)/i);
  return x1?.[0] || "瀏覽器模式";
}

export async function recordRoomDeviceHeartbeat(input: {
  id: string;
  roomNumber: string;
  userAgent: string;
  info?:DeviceInfo;
  phase?:string;
  role?:Origin;
  runtimeVersion: string;
  instant?: boolean;
  avatar?: string | null;
  wakePanel?: SavedRoomDevice["wakePanel"];
  youtubePanel?: SavedRoomDevice["youtubePanel"];
}) {
  const now = Date.now();
  const key=sourceKey(input.id);
  const previous = lastWrites.get(key) || 0;
  if(lastWrites.size>500)for(const [k,v] of lastWrites)if(now-v>60000)lastWrites.delete(k);
  if (now - previous < WRITE_INTERVAL_MS) return;
  {
    // Only store the display acknowledgement, never speech or camera data.
    const a = input.avatar;
    const avatar = a === "orb" || a === "webgl" || a === "canvas" || a === "loading" || a === "retry" || a === "pending"
      ? a : undefined;
    const previousDevice = savedHardware<SavedRoomDevice>(key);
    const info=input.info && !input.info.model && previousDevice?.info?.model
      ? {...input.info,model:previousDevice.info.model,brand:previousDevice.info.brand} : input.info;
    const next: SavedRoomDevice = {
      info, role:input.role||"room",
      phase:input.phase && Object.hasOwn(phases,input.phase)?input.phase:undefined,
      avatar, instant:input.instant,
      wakePanel: input.wakePanel,
      youtubePanel: input.youtubePanel,
      roomNumber: input.roomNumber,
      lastSeenAt: new Date(now).toISOString(),
      nativeVersion: nativeVersion(input.userAgent),
      runtimeVersion: input.runtimeVersion,
    };
    updateHardware(key,now,next);
    lastWrites.set(key,now);
    if (input.instant && (!previousDevice?.instant || previousDevice.runtimeVersion!==input.runtimeVersion ||
        now-Date.parse(previousDevice.lastSeenAt)>ONLINE_MS)) {
      console.info("[instant-response] client=2.2 surface=%s",input.roomNumber||next.role);
    }
    if (info?.model && next.role === "desk" && (previousDevice?.runtimeVersion !== input.runtimeVersion ||
        previousDevice?.info?.model !== info.model || previousDevice?.info?.client !== info.client ||
        now - Date.parse(previousDevice.lastSeenAt) > ONLINE_MS)) {
      console.info("[desk-runtime] model=%s client=%s version=%s",info.model,info.client,input.runtimeVersion);
    }
    if(info && (info.model!==previousDevice?.info?.model || info.brand!==previousDevice?.info?.brand || !previousDevice?.role)) {
      console.info("[nubo-equipment] location=%s brand=%s model=%s",input.roomNumber||next.role,info.brand||"unknown",info.model||"unknown");
    }
    if (!input.roomNumber && avatar && (next.role === "desk" || next.role === "admin") &&
        (previousDevice?.avatar !== avatar || previousDevice.runtimeVersion !== input.runtimeVersion ||
         now - Date.parse(previousDevice.lastSeenAt) > ONLINE_MS)) {
      console.info("[desk-display] surface=%s display=%s",next.role,avatar);
    }
    if (input.roomNumber && (!previousDevice || previousDevice.avatar !== avatar || previousDevice.youtubePanel !== next.youtubePanel ||
        previousDevice.wakePanel !== next.wakePanel || previousDevice.runtimeVersion !== input.runtimeVersion ||
        now - Date.parse(previousDevice.lastSeenAt) > ONLINE_MS)) {
      console.info("[room-avatar] room=%s display=%s youtube=%s wakePanel=%s", input.roomNumber, avatar ?? "unreported", next.youtubePanel ?? "unknown", next.wakePanel ?? "unknown");
    }
  }
}

export async function readRoomDeviceStatuses(includeAll=false): Promise<NuboRoomDeviceStatus[]> {
  const now = Date.now();
  return hardwareList<SavedRoomDevice>()
    .filter(item=>(item.roomNumber || includeAll) && Number.isFinite(Date.parse(item.lastSeenAt)))
    .map(item=>({...item,online:now-Date.parse(item.lastSeenAt)<=ONLINE_MS}));
}

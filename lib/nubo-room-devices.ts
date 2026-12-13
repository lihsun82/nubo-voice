import path from "node:path";
import { readJson, writeJson } from "@/lib/json-store";

import { sourceKey } from "./nubo-usage-store";
import type { DeviceInfo } from "./nubo-device-info";
import { phases, type Origin } from "./nubo-usage";

const FILE = path.join(
  process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"),
  "nubo-room-devices.json",
);
const WRITE_INTERVAL_MS = 5_000;
const ONLINE_MS = 20_000;
const lastWrites = new Map<string, number>();
let writeQueue: Promise<void> = Promise.resolve();

type SavedRoomDevice = {
  id: string;
  roomNumber: string;
  lastSeenAt: string;
  info?:DeviceInfo;
  phase?:string;
  role?:Origin;
  nativeVersion: string;
  runtimeVersion: string;
  wakePanel?: "ready" | "pending" | "disabled";
  youtubePanel?: "ready" | "pending" | "disabled";
  avatar?: "webgl" | "canvas" | "loading" | "retry" | "pending";
};

export type NuboRoomDeviceStatus = Omit<SavedRoomDevice, "id"> & {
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
  avatar?: string | null;
  wakePanel?: SavedRoomDevice["wakePanel"];
  youtubePanel?: SavedRoomDevice["youtubePanel"];
}) {
  const now = Date.now();
  const previous = lastWrites.get(input.id) || 0;
  if (now - previous < WRITE_INTERVAL_MS) return;
  lastWrites.set(input.id, now);
  writeQueue = writeQueue.catch(() => undefined).then(async () => {
    const saved = await readJson<SavedRoomDevice[]>(FILE, []);
    // Only store the display acknowledgement, never speech or camera data.
    const a = input.avatar;
    const avatar = a === "webgl" || a === "canvas" || a === "loading" || a === "retry" || a === "pending"
      ? a : undefined;
    const previousDevice = saved.find(item => item.id === input.id);
    const info=input.info && !input.info.model && previousDevice?.info?.model
      ? {...input.info,model:previousDevice.info.model,brand:previousDevice.info.brand} : input.info;
    const next: SavedRoomDevice = {
      info, role:input.role||"room",
      phase:input.phase && Object.hasOwn(phases,input.phase)?input.phase:undefined,
      avatar,
      wakePanel: input.wakePanel,
      youtubePanel: input.youtubePanel,
      id: input.id,
      roomNumber: input.roomNumber,
      lastSeenAt: new Date(now).toISOString(),
      nativeVersion: nativeVersion(input.userAgent),
      runtimeVersion: input.runtimeVersion,
    };
    if(info && (info.model!==previousDevice?.info?.model || info.brand!==previousDevice?.info?.brand || !previousDevice?.role)) {
      console.info("[nubo-equipment] location=%s brand=%s model=%s",input.roomNumber||next.role,info.brand||"unknown",info.model||"unknown");
    }
    if (input.roomNumber && (!previousDevice || previousDevice.avatar !== avatar || previousDevice.youtubePanel !== next.youtubePanel ||
        previousDevice.wakePanel !== next.wakePanel || previousDevice.runtimeVersion !== input.runtimeVersion ||
        now - Date.parse(previousDevice.lastSeenAt) > ONLINE_MS)) {
      console.info("[room-avatar] room=%s display=%s youtube=%s wakePanel=%s", input.roomNumber, avatar ?? "unreported", next.youtubePanel ?? "unknown", next.wakePanel ?? "unknown");
    }
    await writeJson(FILE, [
      ...saved.filter((item) => item.id !== input.id),
      next,
    ].filter((item) => Date.parse(item.lastSeenAt) > now - 180 * 24 * 60 * 60_000));
  });
  return writeQueue;
}

export async function readRoomDeviceStatuses(includeAll=false): Promise<NuboRoomDeviceStatus[]> {
  const now = Date.now();
  const saved = await readJson<SavedRoomDevice[]>(FILE, []);
  return saved
    .filter((item) => (item.roomNumber || includeAll) && Number.isFinite(Date.parse(item.lastSeenAt)))
    .map(({ id, ...item }) => ({
      ...item,
      deviceKey: sourceKey(id),
      online: now - Date.parse(item.lastSeenAt) <= ONLINE_MS,
    }))
    .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
}

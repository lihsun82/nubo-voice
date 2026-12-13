import path from "node:path";
import { readJson, writeJson } from "@/lib/json-store";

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
    const next: SavedRoomDevice = {
      avatar,
      wakePanel: input.wakePanel,
      youtubePanel: input.youtubePanel,
      id: input.id,
      roomNumber: input.roomNumber,
      lastSeenAt: new Date(now).toISOString(),
      nativeVersion: nativeVersion(input.userAgent),
      runtimeVersion: input.runtimeVersion,
    };
    const previousDevice = saved.find(item => item.id === input.id);
    if (!previousDevice || previousDevice.avatar !== avatar || previousDevice.youtubePanel !== next.youtubePanel ||
        previousDevice.wakePanel !== next.wakePanel || previousDevice.runtimeVersion !== input.runtimeVersion ||
        now - Date.parse(previousDevice.lastSeenAt) > ONLINE_MS) {
      console.info("[room-avatar] room=%s display=%s youtube=%s wakePanel=%s", input.roomNumber, avatar ?? "unreported", next.youtubePanel ?? "unknown", next.wakePanel ?? "unknown");
    }
    await writeJson(FILE, [
      ...saved.filter((item) => item.id !== input.id),
      next,
    ].filter((item) => Date.parse(item.lastSeenAt) > now - 180 * 24 * 60 * 60_000));
  });
  return writeQueue;
}

export async function readRoomDeviceStatuses(): Promise<NuboRoomDeviceStatus[]> {
  const now = Date.now();
  const saved = await readJson<SavedRoomDevice[]>(FILE, []);
  return saved
    .filter((item) => item.roomNumber && Number.isFinite(Date.parse(item.lastSeenAt)))
    .map(({ id, ...item }) => ({
      ...item,
      deviceKey: id.slice(0, 8),
      online: now - Date.parse(item.lastSeenAt) <= ONLINE_MS,
    }))
    .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
}

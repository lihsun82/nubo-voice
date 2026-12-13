import { getNuboGuestConfigSnapshot } from "./nubo-guest-features.ts";

export type MediaCommand = { action: "play"; query: string } | { action: "pause" | "resume" | "stop" };
export type MediaResult = { ok: boolean; status: string };
type Receiver = (cmd: MediaCommand) => Promise<MediaResult>;
let active: { room: string; receive: Receiver } | undefined;
let mediaActive = false;
export const roomMediaActive = () => mediaActive;
export function setRoomMediaActive(next:boolean) {
  if (next === mediaActive) return;
  mediaActive = next;
  window.dispatchEvent(new Event("nubo:room-media"));
}

// One player per kiosk. An unmounted or re-paired page cannot receive late commands.
export function bindRoomYouTube(room: string, receive: Receiver) {
  active = { room, receive };
  return () => { if (active?.receive === receive) active = undefined; };
}

export async function roomYouTube(name: string, args: Record<string,unknown>): Promise<MediaResult> {
  const { room, musicEnabled } = getNuboGuestConfigSnapshot();
  if (!room || !musicEnabled || !active || room.roomNumber !== active.room) {
    return { ok: false, status: "unavailable" };
  }
  const { action, query } = args;
  if (name === "open_youtube" && typeof query === "string" && query.trim() && query.trim().length <= 160) {
    return active.receive({ action: "play", query: query.trim() });
  }
  if (name === "control_youtube" && (action === "pause" || action === "resume" || action === "stop")) {
    return active.receive({ action });
  }
  return { ok: false, status: "invalid_request" };
}

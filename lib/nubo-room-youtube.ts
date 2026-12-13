import { getNuboGuestConfigSnapshot } from "./nubo-guest-features.ts";

export type MediaCommand = { action: "play"; query: string } | { action: "pause" | "resume" | "stop" };
export type MediaResult = { ok: boolean; status: string; title?: string };
type Receiver = (cmd: MediaCommand, byVoice: boolean) => Promise<MediaResult>;
let active: { room: string; receive: Receiver } | undefined;

// One player per kiosk. An unmounted or re-paired page cannot receive late commands.
export function bindRoomYouTube(room: string, receive: Receiver) {
  active = { room, receive };
  return () => { if (active?.receive === receive) active = undefined; };
}

export async function roomYouTube(name: string, args: Record<string,unknown>, byVoice=true): Promise<MediaResult> {
  const { room, musicEnabled } = getNuboGuestConfigSnapshot();
  if (!room || !musicEnabled || !active || room.roomNumber !== active.room) {
    return { ok: false, status: "unavailable" };
  }
  const { action, query } = args;
  if (name === "open_youtube" && typeof query === "string" && query.trim() && query.trim().length <= 160) {
    return active.receive({ action: "play", query: query.trim() }, byVoice);
  }
  if (name === "control_youtube" && (action === "pause" || action === "resume" || action === "stop")) {
    return active.receive({ action }, byVoice);
  }
  return { ok: false, status: "invalid_request" };
}

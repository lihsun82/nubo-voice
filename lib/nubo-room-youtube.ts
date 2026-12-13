import { musicShortcut } from "./nubo-room-music-turn.ts";
import { getNuboGuestConfigSnapshot } from "./nubo-guest-features.ts";

export type MediaCommand = { action: "play"; query: string } | { action: "pause" | "resume" | "stop" | "next" };
export type MediaResult = { ok: boolean; status: string; title?: string };
type Receiver = (cmd: MediaCommand, byVoice: boolean) => Promise<MediaResult>;
let active: { room: string; receive: Receiver; hasTrack:()=>boolean } | undefined;

export function roomHasMusic(room:string | null) {
  return !!room && room===active?.room && active.hasTrack();
}

// One player per kiosk. An unmounted or re-paired page cannot receive late commands.
export function bindRoomYouTube(room: string, receive: Receiver, hasTrack:()=>boolean) {
  active = { room, receive, hasTrack };
  return () => { if (active?.receive === receive) active = undefined; };
}

export async function roomYouTube(name: string, args: Record<string,unknown>, byVoice=true): Promise<MediaResult> {
  const { room, musicEnabled } = getNuboGuestConfigSnapshot();
  if (!room || !musicEnabled || !active || room.roomNumber !== active.room) {
    return { ok: false, status: "unavailable" };
  }
  const { action, query } = args;
  if (name === "open_youtube" && typeof query === "string" && query.trim() && query.trim().length <= 160) {
    const shortcut=byVoice && musicShortcut(query);
    if(shortcut) return active.receive({action:shortcut},true);
    return active.receive({ action: "play", query: query.trim() }, byVoice);
  }
  if (name === "control_youtube" && (action === "pause" || action === "resume" || action === "next" || action === "stop")) {
    return active.receive({ action }, byVoice);
  }
  return { ok: false, status: "invalid_request" };
}

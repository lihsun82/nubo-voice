import type { GoogleHomePayload } from "./google-home-native";

export type Power = "on" | "off";
export type HomeItem = {
  structure: string; room: string; device: string; on: boolean; off: boolean;
};
export type HomeTarget = { structure: string; room: string; device: string };
export type HomeJob = { id: string; action: Power | "scan"; target?: HomeTarget; count: number };
export type RemoteView = {
  id: string; online: boolean; busy: boolean; devices: HomeItem[]; version: string; failed: boolean;
};

function matches(left: string, right: string) {
  const a = left.trim().toLowerCase();
  const b = right.trim().toLowerCase();
  return a.includes(b) || b.includes(a);
}

// Mirror X1's native substring matcher, including empty room names.
// Never enable a named command if another device could receive it.
export function homeItems(scan: GoogleHomePayload): HomeItem[] {
  const devices = scan.devices ?? [];
  return devices.map(d => {
    const unique = d.device.trim() !== "" && devices.filter(other =>
      (!d.room.trim() || matches(other.room, d.room)) && matches(other.device, d.device)).length === 1;
    return {
      structure: d.structure, room: d.room, device: d.device,
      on: unique && !!d.controllable && d.onSupported !== false,
      off: unique && !!d.controllable && d.offSupported !== false,
    };
  });
}

export function targetCount(items: HomeItem[], target: HomeTarget, action: Power) {
  const { structure, room, device } = target;
  if (!device.trim() && !room.trim()) return 0;
  const exact = items.filter(d => d.structure === structure && d.room === room &&
    (!device || d.device === device));
  if (device) return exact.length === 1 && exact[0][action] ? 1 : 0;
  // Room commands affect every device with an OnOff trait. Reject partial,
  // ambiguous or cross-home matches. Read-only devices are never commanded.
  if (items.some(d => matches(d.room, room) && (d.room !== room || d.structure !== structure))) return 0;
  return exact.filter(d => d[action]).length;
}

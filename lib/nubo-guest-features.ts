// Guest defaults stay safe until a paired tablet receives owner settings.
export const NUBO_GUEST_MUSIC_ENABLED = false;

export type NuboGuestRuntimeConfig = {
  liveDial?: import('./nubo-web-voice').Motif;
  x1Avatar?: import("./nubo-desk-avatar").DeskAvatarSettings;
  revision: number;
  runtimeVersion: string;
  musicEnabled: boolean;
  wake201?: number;
  roomWakeEnabled?: boolean;
  roomWakePhrase?: string;
  idleSeconds: number;
  wakeWords: string[];
  voiceProfile: { engine: "gemini" | "openai"; voice: string; personality: string } | null;
  voiceTuning: Record<string, number> | null;
  room: {
    roomNumber: string;
    assistantName: string;
    weatherEnabled: boolean;
    lightEnabled: boolean;
    weatherLocation: string;
    lightRoom: string;
    lightDevice: string;
  } | null;
};

let snapshot: NuboGuestRuntimeConfig = {
  revision: 1,
  runtimeVersion: "web-local",
  musicEnabled: NUBO_GUEST_MUSIC_ENABLED,
  idleSeconds: 30,
  wakeWords: ["嗨nubo", "嗨 nubo", "ha nubo", "nubo", "兄弟", "有人嗎"],
  voiceProfile: null,
  voiceTuning: null,
  room: null,
};

export function getNuboGuestConfigSnapshot() {
  return snapshot;
}

export function setNuboGuestConfigSnapshot(value: NuboGuestRuntimeConfig) {
  snapshot = value;
}

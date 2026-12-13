// Only visual preferences belong here. No camera, microphone or voice settings.
export type DeskAvatarSettings = {
  mouthSpeed: number;
  mouthAmount: number;
  laptop: boolean;
  gestures: boolean;
};

export const deskAvatarDefaults: DeskAvatarSettings = {
  mouthSpeed: 80, mouthAmount: 100, laptop: true, gestures: true,
};

export function isDeskAvatarSettings(value: unknown): value is DeskAvatarSettings {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !Object.hasOwn(deskAvatarDefaults,key))) return false;
  const s = value as Partial<DeskAvatarSettings>;
  const step = (n: unknown, max: number) => typeof n === "number" && n >= 60 && n <= max && n % 5 === 0;
  return step(s.mouthSpeed,100) && step(s.mouthAmount,120) &&
    typeof s.laptop === "boolean" && typeof s.gestures === "boolean";
}

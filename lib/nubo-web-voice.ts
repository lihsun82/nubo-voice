export const LIVE_MODEL = "gpt-live-1.1";
export const LIVE_OPTIONS = {
  gleam: "Sol 風格 · Gleam 美式女聲",
  marin: "Marin · 自然女聲",
  shimmer: "Shimmer · 輕柔女聲",
} as const;

export const LIVE_SLIDERS = [
  { key: "speed", label: "語速", min: 0.85, max: 1.15, step: 0.01 },
  { key: "perceivedPitch", label: "感知音高", min: -30, max: 30, step: 1 },
  { key: "brightness", label: "明亮度", min: -8, max: 8, step: 0.5 },
  { key: "cadence", label: "頓挫感", min: 0, max: 100, step: 1 },
] as const;

export type LiveSettings = { voice: keyof typeof LIVE_OPTIONS } &
  Record<(typeof LIVE_SLIDERS)[number]["key"], number>;

export const LIVE_DEFAULTS: LiveSettings = {
  voice: "marin", speed: 1.09, perceivedPitch: 22, brightness: 3, cadence: 56,
};

export type WebVoiceSettings = LiveSettings & { enabled: boolean };
export const WEB_DEFAULTS: WebVoiceSettings = { ...LIVE_DEFAULTS, enabled: true };

export function isNativeVoiceApp() {
  return typeof window !== "undefined" && ("NuboNative" in window || /\b(?:AinuboX1|NuboX1)\b/i.test(navigator.userAgent));
}

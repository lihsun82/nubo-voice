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
  voice: "gleam", speed: 1, perceivedPitch: 0, brightness: 2, cadence: 45,
};

export function isLiveSettings(value: unknown): value is LiveSettings {
  if (!value || typeof value !== "object") return false;
  const settings = value as Record<string, unknown>;
  return typeof settings.voice === "string" && Object.hasOwn(LIVE_OPTIONS, settings.voice) &&
    LIVE_SLIDERS.every(({ key, min, max }) => {
      const n = settings[key];
      return typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
    });
}

export const LIVE_MODEL = "gpt-live-1.1";
export const LIVE_OPTIONS = {
  gleam: "Sol 風格 · Gleam 美式女聲",
  marin: "Marin · 自然女聲",
  shimmer: "Shimmer · 輕柔女聲",
  cedar: "Cedar",
  coral: "Coral",
  sage: "Sage",
  ash: "Ash",
  echo: "Echo",
  willow: "Willow",
} as const;

export const LIVE_SLIDERS = [
  { key: "speed", label: "語速", min: 0.85, max: 1.15, step: 0.01 },
  { key: "perceivedPitch", label: "感知音高", min: -30, max: 30, step: 1 },
  { key: "brightness", label: "明亮度", min: -8, max: 8, step: 0.5 },
  { key: "cadence", label: "頓挫感", min: 0, max: 100, step: 1 },
] as const;

// Zero preserves the original instructions. Nonzero levels describe delivery,
// not numeric controls on the upstream speech synthesizer.
export const DELIVERY = [
  { key: "gentleness", label: "溫柔度", low: "俐落", high: "柔和" },
  { key: "friendliness", label: "親切度", low: "客觀", high: "親切" },
  { key: "expression", label: "情緒豐富度", low: "沉穩", high: "富有情感" },
  { key: "pauses", label: "說話停頓", low: "短", high: "長" },
  { key: "taiwanAccent", label: "台灣口音程度", low: "淡", high: "明顯" },
  { key: "energy", label: "活潑程度", low: "平靜", high: "活潑" },
  { key: "formality", label: "正式程度", low: "口語", high: "正式" },
  { key: "detail", label: "回答詳細程度", low: "精簡", high: "詳細" },
] as const;

export type Delivery = Record<(typeof DELIVERY)[number]["key"], number>;
export const DEFAULT_DELIVERY: Delivery = {
  gentleness: 0, friendliness: 0, expression: 0, pauses: 0,
  taiwanAccent: 0, energy: 0, formality: 0, detail: 0,
};

export function levelText(level: number, low: string, high: string) {
  if (!level) return "沿用原設定";
  return (Math.abs(level) === 1 ? "稍微" : "更") + (level < 0 ? low : high);
}

export function deliveryInstructions(delivery: Delivery) {
  const directions: string[] = [];
  for (const { key, label, low, high } of DELIVERY) {
    const level = delivery[key];
    if (!level) continue;
    const target = levelText(level, low, high);
    if (key === "taiwanAccent") directions.push("只在說華語時，台灣口音" + target);
    else if (key === "detail") directions.push("一般回答" + target + "，保留訂房、查詢及安全必要資訊，不猜測");
    else if (key === "pauses") directions.push("句間停頓" + target + "，不改變字速");
    else directions.push(label + "調整為" + target);
  }
  return directions.length ? ["說話風格微調。" + directions.join("。") + "。"] : [];
}

export type LiveSettings = { voice: keyof typeof LIVE_OPTIONS; delivery: Delivery } &
  Record<(typeof LIVE_SLIDERS)[number]["key"], number>;

export const LIVE_DEFAULTS: LiveSettings = {
  voice: "marin", delivery: DEFAULT_DELIVERY, speed: 1.09, perceivedPitch: 22, brightness: 3, cadence: 56,
};

export type WebVoiceSettings = LiveSettings & { enabled: boolean };
export const WEB_DEFAULTS: WebVoiceSettings = { ...LIVE_DEFAULTS, enabled: true };

export type ActiveLiveVoice = LiveSettings & { model: typeof LIVE_MODEL };

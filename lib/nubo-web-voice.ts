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
  willow: "Willow · 愛爾蘭英語女聲",
  alloy: "Alloy", ballad: "Ballad", verse: "Verse",
  yomna: "Yomna · 阿拉伯語女聲",
  nader: "Nader · 阿拉伯語男聲",
  pearl: "Pearl · 澳洲英語女聲",
  quartz: "Quartz · 澳洲英語女聲",
  ripple: "Ripple · 澳洲英語男聲",
  halo: "Halo · 英式英語女聲",
  vesper: "Vesper · 英式英語男聲",
  aabha: "Aabha · 印度英語女聲",
  stone: "Stone · 愛爾蘭英語男聲",
  meridian: "Meridian · 北美英語男聲",
  bossa: "Bossa · 葡語女聲",
  tempo: "Tempo · 葡語男聲",
  beacon: "Beacon · 菲律賓英語男聲",
  delta: "Delta · 美南英語女聲",
  cinder: "Cinder · 美南英語男聲",
  calandria: "Calandria · 西語女聲",
  compas: "Compás · 西語男聲",
  hornero: "Hornero · 西語男聲",
  luciernaga: "Luciérnaga · 西語女聲",
  destello: "Destello · 西語男聲",
  senda: "Senda · 西語女聲",
  lino: "Lino · 西語男聲",
  nuri: "Nuri · 德語女聲",
  juni: "Juni · 德語女聲",
  flitz: "Flitz · 德語男聲",
  brise: "Brise · 法語女聲",
  sillage: "Sillage · 法語男聲",
  nira: "Nira · 印地語女聲",
  harema: "Harema · 日語女聲",
  shida: "Shida · 日語男聲",
  noeul: "Noeul · 韓語女聲",
  sandeul: "Sandeul · 韓語男聲",
  bailin: "Bailin · 華語女聲",
  tanyang: "Tanyang · 華語男聲",
  yaz: "Yaz · 土耳其語女聲",
  orkun: "Orkun · 土耳其語男聲",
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

export const STYLE = [
  { key:"intonation", label:"音調起伏", low:"平穩", high:"抑揚分明" },
  { key:"ending", label:"句尾走向", low:"下沉", high:"上揚" },
  { key:"rhythm", label:"節奏變化", low:"均勻", high:"有快慢變化" },
  { key:"emphasis", label:"重音", low:"輕", high:"鮮明" },
  { key:"articulation", label:"咬字", low:"放鬆", high:"清晰" },
  { key:"resonance", label:"共鳴", low:"輕薄", high:"厚實" },
  { key:"air", label:"氣聲", low:"紮實", high:"輕柔帶氣" },
  { key:"projection", label:"發聲力度", low:"輕聲", high:"響亮" },
  { key:"smile", label:"笑意", low:"中性", high:"帶笑" },
  { key:"empathy", label:"同理語氣", low:"平實", high:"溫暖" },
] as const;
export const MANNER = {
  natural:"沿用原風格", relaxed:"自然閒聊", concierge:"專業禮賓", warm:"溫暖陪伴",
  bright:"明快活潑", calm:"安定舒緩", whisper:"耳語", host:"播報", story:"說故事",
};
export const CURVES = { arch:"先升後降", rise:"逐音上行", fall:"逐音下行", wave:"高低交替", free:"自由發揮" };
export const SYLLABLES = { mm:"嗯", oo:"嗚", la:"啦" };
export const TIMBRES = { bell:"玻璃鈴", felt:"柔和琴音", pure:"純音", wood:"木琴" };
export const NOTES = ["C4","D4","E4","F4","G4","A4","B4","C5","D5","E5","F5","G5","A5","B5","C6"] as const;
export type Motif = {enabled:boolean; notes:number[]; bpm:number; volume:number; timbre:keyof typeof TIMBRES};
export type ResponsePace = "low"|"medium"|"high";
export type Studio = {
  style: Record<(typeof STYLE)[number]["key"],number>;
  manner:keyof typeof MANNER; brand:"auto"|"syllables"|"spell";
  desk:ResponsePace; room:ResponsePace;
  hum:{enabled:boolean; shape:keyof typeof CURVES; syllable:keyof typeof SYLLABLES; seconds:number};
  motif:Motif;
};
export const STUDIO:Studio = {
  style:{intonation:0,ending:0,rhythm:0,emphasis:0,articulation:0,resonance:0,air:0,projection:0,smile:0,empathy:0},
  manner:"natural",brand:"auto",desk:"low",room:"medium",
  hum:{enabled:false,shape:"arch",syllable:"mm",seconds:2},
  motif:{enabled:false,notes:[2,4,7,6],bpm:108,volume:35,timbre:"bell"},
};
export type LiveSettings = { studio?:Studio; voice: keyof typeof LIVE_OPTIONS; delivery: Delivery } &
  Record<(typeof LIVE_SLIDERS)[number]["key"], number>;

export const LIVE_DEFAULTS: LiveSettings = {
  voice: "marin", delivery: DEFAULT_DELIVERY, speed: 1.09, perceivedPitch: 22, brightness: 3, cadence: 56,
};

export type WebVoiceSettings = LiveSettings & { enabled: boolean };
export const WEB_DEFAULTS: WebVoiceSettings = { ...LIVE_DEFAULTS, enabled: true, studio:STUDIO };

export type ActiveLiveVoice = LiveSettings & { model: typeof LIVE_MODEL };

export function humDirection(hum:Studio["hum"]) {
  return "只用「"+SYLLABLES[hum.syllable]+"」輕哼約 "+hum.seconds+" 秒的原創短旋律，音調"+CURVES[hum.shape]+"，無伴奏，不加解說，不模仿現有歌曲。";
}
export function voiceDirections(settings:LiveSettings,preview=false) {
  const {voice,speed,perceivedPitch,brightness,cadence,studio=STUDIO}=settings;
  const result = [
    voice === "gleam" ? "用放鬆、俐落的北美女聲，語氣親切、略帶笑意。"
      : voice === "marin" || voice === "shimmer" ? "保留所選女聲，自然放鬆，像面對面聊天。"
      : "保留所選聲線的自然音色，像面對面聊天。",
    "語速約為日常對話的 " + speed.toFixed(2) + " 倍，數字要清楚。感知音高 " + perceivedPitch +
      "（-30 低至 30 高），明亮度 " + brightness + "（-8 柔暗至 8 明亮），頓挫感 " + cadence + "（0 平順至 100 強調）。不要朗讀參數。",
    ...deliveryInstructions(settings.delivery),
  ];
  const tuning=STYLE.filter(t=>studio.style[t.key]).map(t=>
    t.label+levelText(studio.style[t.key],t.low,t.high));
  if(studio.manner!=="natural")tuning.unshift("採用"+MANNER[studio.manner]+"的說話方式");
  if(tuning.length)result.push("以下微調優先於一般語氣描述，"+tuning.join("、")+"。保留語言聲調、問句語意與數字清晰度。遇緊急或客訴時清楚平穩，不帶笑或耳語。");
  if(studio.brand==="syllables")result.push("品牌 NUBO 請連讀為兩個音節 Nu-bo（努波），不要分開拼字母，其他詞維持原文。");
  if(studio.brand==="spell")result.push("品牌 NUBO 請逐一念出四個英文字母 N U B O，其他詞維持原文。");
  if(!preview && studio.hum.enabled)result.push("僅在旅客明確請你即興哼旋律時，"+humDirection(studio.hum)+"不可主動哼唱，不改迎賓、點歌或工具流程。旅客開口立刻停止。");
  return result;
}
export function replyPace(settings:LiveSettings,desk:boolean) {
  const studio=settings.studio??STUDIO;
  return desk ? {speech_eagerness:studio.desk} : studio.room==="medium"?{}:{speech_eagerness:studio.room};
}

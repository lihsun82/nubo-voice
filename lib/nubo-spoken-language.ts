import { normalizeNuboGuestLanguage } from "./nubo-guest-language.ts";

export const NUBO_KIOSK_LANGUAGES = [
  ["zh", "繁體中文", "繁中"],
  ["nan", "台語", "台語"],
  ["en", "English", "EN"],
  ["ja", "日本語", "JA"],
  ["ko", "한국어", "KO"],
  ["vi", "Tiếng Việt", "VI"],
] as const;

export type NuboKioskLanguage = (typeof NUBO_KIOSK_LANGUAGES)[number][0];

export type NuboTextLanguage = Exclude<NuboKioskLanguage, "nan">;
export type LanguagePreference = NuboKioskLanguage | "auto";

const NEUTRAL_WORDS = new Set(["nubo", "ainubo", "hotel", "hotels", "line", "qr", "code", "wi", "fi", "wifi", "ai", "ok", "okay", "yes", "no", "um", "uh"]);
const ENGLISH_WORDS = new Set(["the", "this", "my", "you", "your", "we", "our", "with", "need", "would", "please", "where", "what", "how", "have", "want", "there", "are", "can", "could"]);
const ENGLISH_HOTEL_WORDS = /\b(?:breakfast|parking|room|tonight|tomorrow|check[ -]?(?:in|out)|booking|reservation|luggage|available)\b/iu;
const ENGLISH_REPLY_WORDS = /\b(?:am|is|are|was|were|do|does|did|will|let|would|could|can|have|has|the|this|your|we|please|yes|no|here|thank|hello|welcome|sure|certainly|sorry|unfortunately|good|of|at|to)\b/iu;
const HOKKIEN_WORDING = /(?:我|阮|咱|恁)欲|歇睏|歇暝|一暝|佇遮|佇佗|偌濟|佗位|欲睏|袂使|袂曉|無代誌|這馬(?!路|桶|上|車|克杯)|共[你恁](?:查|看|講)|閒間|食飽未|guá\s+beh/iu;
const TAIGI_PHRASES = /(?:你|汝|恁)(?:食|呷)?飽未|汝好|欲去佗|有閒房無|今仔暗|今暝|明仔早|這陣仔|幾點矣|足感心|真歹勢|有法度無|敢會當|欲(?:訂房|蹛|住|入房|退房|問|去|食|揣)|欲按怎|按怎(?:行|去|用|開|辦|算|做|走)|有影無|(?<![不沒])敢有|敢會使|會使無|會當無|幾若|偌久|偌遠|幾點仔|佗一爿|佇(?:佗|遮|遐|叨)|咧佗|有啥物|啥物|啥時陣|今仔日|明仔載|透早|暗時|食飽|欲食|呷飽未|睏一暗|一暗偌|遮有|阮欲|阮有|恁兜|恁遮|毋知|毋免|毋是|袂曉|有(?:空房|房間|房|位|通|早餐)無|幾箍|幾暝|啥款|按呢敢|敢通|歹勢.{0,6}(?:欲|敢|佇)|恁有空房/u;

export function hasTaigiSpeech(text: string) {
  const line = text.normalize("NFKC").trim().toLowerCase();
  const compact = line.replace(/\s+/gu, "");
  if (/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(compact)) return false;
  if (HOKKIEN_WORDING.test(compact) || TAIGI_PHRASES.test(compact)) return true;
  const roman = line.normalize("NFD").replace(/\p{M}/gu,"").replace(/[-‐‑]+/gu," ");
  return /\b(?:gua beh|gua bo|li ho|lin chia|to sia|to siah|tsit me|tshit tho|an tsuann|to ui|gua si|kam u pang|gua ai|gua bueh|tai gi|tai gu|tsiah pa bue|chiah pa be|kin a jit|bin a tsai|m chai|kam u khang pang)\b/u.test(roman) &&
    !/\b(?:mr|ms|mrs|name|reservation|my|i am)\b/u.test(roman);
}

const TRANSCRIPT_LANGUAGE_CODES = new Map<string, NuboKioskLanguage>([
  ["chi", "zh"], ["cmn", "zh"], ["nan", "zh"], ["yue", "zh"], ["zho", "zh"],
  ["eng", "en"], ["jpn", "ja"], ["kor", "ko"], ["vie", "vi"],
]);
const REQUESTED_LANGUAGE_NAMES = new Map<string, NuboKioskLanguage>([
  ["中文", "zh"], ["國語", "zh"], ["国语", "zh"], ["chinese", "zh"], ["mandarin", "zh"],
  ["台灣國語", "zh"], ["臺灣國語", "zh"], ["台灣華語", "zh"], ["臺灣華語", "zh"], ["華語", "zh"],
  ["英文", "en"], ["英語", "en"], ["英语", "en"], ["english", "en"],
  ["日文", "ja"], ["日語", "ja"], ["日语", "ja"], ["日本語", "ja"], ["japanese", "ja"],
  ["韓文", "ko"], ["韩文", "ko"], ["韓語", "ko"], ["韩语", "ko"], ["korean", "ko"],
  ["越南文", "vi"], ["越南語", "vi"], ["越南语", "vi"], ["vietnamese", "vi"],
  ["台語", "nan"], ["台语", "nan"], ["台灣話", "nan"], ["臺灣話", "nan"], ["臺灣台語", "nan"], ["臺灣臺語", "nan"], ["台灣臺語", "nan"], ["臺語", "nan"], ["台灣台語", "nan"],
  ["閩南語", "nan"], ["闽南语", "nan"], ["台灣閩南語", "nan"], ["臺灣閩南語", "nan"],
  ["taiwanese", "nan"], ["taiwanese hokkien", "nan"], ["hokkien", "nan"],
]);

export function requestedLanguage(text: string) {
  const firstClause = text.split(/[。！？?!;；\n]/u, 1)[0].trim();
  if (/^(?:請|麻煩|請你|請您)?(?:用|講|說|換成|改講|改用|切換到|會曉講|會講|你會講|你會曉講|咱講|咱來講|咱來用)?(?:台語|臺語|台语|台灣話|臺灣話|[台臺]灣[台臺]語|(?:[台臺]灣)?閩南語|闽南语)(?:啦|嗎|無|好無|好嗎|可以嗎|回答|回覆)?$/u.test(firstClause.replace(/[\s，,]/gu, ""))) return "nan";
  const chineseClause = firstClause.replace(/^(?:你好|您好)[、，,\s]+/u, "").split(/[，,]/u, 1)[0];
  const chinese = chineseClause.replace(/[\s\p{P}]+/gu, "").match(
    /^(?:請|请|麻煩|麻烦)?(?:你|您|我)?(?:可(?:不可以|以))?(?:切[換换](?:到|成|為|为)?|[換换]成|改[用講讲說说]|[用講讲說说])(\p{L}+?)(?:和我[說说][話话]|回答我?|回[覆复]我?)?(?:可以[嗎吗]|好[嗎吗]|[嗎吗]|謝謝|谢谢)?$/u,
  );
  const english = firstClause.match(/^(?:(?:please|could you|can you|would you)\s+)*(?:switch to|use|speak|answer in|reply in|continue in)\s+([a-z]+(?: hokkien)?)(?:\s*,?\s*please)?(?:[.,]|$)/iu)
    ?? firstClause.match(/^([a-z]+(?: hokkien)?)(?:\s*,?\s*please)?[. ]*$/iu);
  return REQUESTED_LANGUAGE_NAMES.get(chinese?.[1] ?? english?.[1] ?? "");
}

export function detectSpokenLanguage(text: string, languageCode: unknown, readLanguageRequest = true): NuboKioskLanguage | null {
  const normalized = text.normalize("NFKC").trim().toLowerCase();
  const words = normalized.match(/\p{L}+/gu) ?? [];
  if (!words.length || words.every((word) => NEUTRAL_WORDS.has(word))) return null;
  const requested = readLanguageRequest ? requestedLanguage(normalized) : null;
  if (requested) return requested;
  if (hasTaigiSpeech(normalized)) return "nan";

  const primary = typeof languageCode === "string" ? languageCode.trim().toLowerCase().split(/[-_]/)[0] : "";
  const supported = TRANSCRIPT_LANGUAGE_CODES.get(primary) ?? NUBO_KIOSK_LANGUAGES.find(([id]) => id === primary)?.[0];
  const kana = (normalized.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? []).length;
  const hangul = (normalized.match(/\p{Script=Hangul}/gu) ?? []).length;
  const han = (normalized.match(/\p{Script=Han}/gu) ?? []).length;

  // Kana and Hangul also disambiguate transcripts with missing or incorrect language metadata.
  if (hangul > kana) return "ko";
  if (kana > 0) return "ja";
  const plain = normalized.normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
  if (supported === "vi" || /[ăđơư\u1ea0-\u1ef9]/u.test(normalized) ||
    /\b(?:xin chao|cam on|toi muon|cho toi|dat phong|khach san|phong nghi|bao nhieu|o dau)\b/u.test(plain)) return "vi";
  if (primary && !supported && primary !== "und") return null;
  if (han >= 2) {
    if (/你好|您好|謝謝|谢谢|請問|请问/u.test(normalized)) return "zh";
    if (/予約|宿泊|荷物|部屋|受付|朝食|満室|駐車場|電話番号|日本語/u.test(normalized)) return "ja";
    if (supported === "ja" || supported === "ko") return supported;
    return "zh";
  }
  if (supported === "ko" || supported === "ja") return supported;
  if (/\b(?:konnichiwa|arigatou|ohayou|sumimasen|onegaishimasu)\b/u.test(plain)) return "ja";

  const englishWords = new Set(words.filter((word) => ENGLISH_WORDS.has(word)));
  if (englishWords.size >= 2 || (supported === "en" && words.length >= 2) ||
      (ENGLISH_HOTEL_WORDS.test(plain) && (englishWords.size > 0 || words.length === 1)) ||
      (words.length >= 2 && /^(?:where|when|what|how|please)\b/u.test(normalized)) ||
      /^(?:hi|hello|thanks|thank you|good (?:morning|afternoon|evening)|check (?:in|out))[\s.!?]*$/u.test(normalized)) return "en";
  return null;
}

export function detectNuboGuestSpeechLanguage(text: string, languageCode?: unknown) {
  const reported = normalizeNuboGuestLanguage(languageCode);
  const detected = detectSpokenLanguage(text, undefined, false);
  if (detected === "en" && !/[^\p{Script=Latin}\P{L}]/u.test(text)) return "en";
  if ((!reported || reported === "zh" || reported === "nan") && hasTaigiSpeech(text)) return "nan";
  // A dialect label alone can be wrong, especially for Mandarin spoken in Taiwan.
  if (reported === "nan") return detected ?? (/\p{Script=Han}/u.test(text) ? "zh" : null);
  return reported ?? detected;
}

export function detectNuboGuestReplyLanguage(text: string, languageCode?: unknown) {
  return requestedLanguage(text.normalize("NFKC").trim().toLowerCase()) ?? detectNuboGuestSpeechLanguage(text, languageCode);
}

export function checkNuboEnglishReply(text: string, complete: boolean) {
  const normalized = text.normalize("NFKC").trim();
  if (/[^\p{Script=Latin}\P{L}]/u.test(normalized)) return "mismatch";
  if (detectSpokenLanguage(normalized, undefined, false) === "vi") return "mismatch";
  const words = normalized.match(/[a-z]+/giu) ?? [];
  const hasEnglishWords = ENGLISH_REPLY_WORDS.test(normalized) || ENGLISH_HOTEL_WORDS.test(normalized);
  if (hasEnglishWords && (words.length >= 2 || (words.length === 1 && (complete || /[.!?]$/u.test(normalized))))) return "match";
  return "waiting";
}

export function checkNuboMandarinReply(text: string, complete: boolean, languageCode?: unknown) {
  const normalized = text.normalize("NFKC").trim();
  if (hasTaigiSpeech(normalized) || normalizeNuboGuestLanguage(languageCode) === "nan") return "mismatch";
  return normalized || complete ? "match" : "waiting";
}

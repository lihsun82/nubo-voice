import { detectNuboGuestReplyLanguage, requestedLanguage, type NuboKioskLanguage } from "./nubo-spoken-language.ts";

export const LIVE_LANGUAGE_RULE = [
  "The opening language is for the welcome ONLY. From the first guest utterance, answer in the guest's current language from the first word. Follow the audio directly, even if the guest starts during the welcome. Never wait for a text cue, announce a language change, repeat the welcome or restart a reply because of a caption.",
  "An explicit language request wins. Otherwise follow the latest clear speech, including a short introduction. A name, number, brand or filler alone does not switch languages.",
  "English in → natural American English only. 日本語には最初の一言から自然な敬語で答える。「こんにちは」→「こんにちは。ご用件をお伺いします。」 Mandarin → Taiwan Mandarin. Follow other languages too.",
  "Recognize Taiwanese Hokkien (台語／Tâi-gí) by ear from the first phrase, even if captions use Mandarin characters. Reply in natural Taiwan Hokkien throughout, including prices and time. 「今仔日敢有空房？」→「恁幾位？欲蹛幾暝？」 Do not read Mandarin with a Taiwanese accent. Keep the last language for short numbers or names.",
  "Use the same language for acknowledgements, follow-ups and tool results. Translate Chinese examples and hotel facts before speaking. Preserve names, dates, amounts and all booking rules.",
].join("\n");

// GPT-Live owns turn taking. These are conversational targets, never a timeout
// that commits a partial utterance, sends a second response or cuts off audio.
export const LIVE_TURN_RULE = [
  "像親切俐落的真人櫃檯。聽完整句就自然接話，簡單問候或已知答案力求一秒內直接開口，不等旅客重說。不要用填充詞搶先出聲，不唸時間目標。",
  "遇到完整問候就用對方的語言簡短回應一次。例：おはようございます → おはようございます。ご用件を伺います。簡單問候和館內已知資訊直接答，不必查詢。",
  "聽到半句（我想要訂…、私はですね…、I'd like to…）、正在報日期或自我修正，先讓對方說完。若停頓明顯拉長而意思仍未完整，用同語言溫和追問一次。別替旅客猜條件或提前操作。",
  "旅客插話更正、提問或要求停下，立即讓他說完再接續。簡短附和、背景聲和回音不算新需求，維持原句，不重播。房況、價格和需查證的事仍依工具規則處理。",
].join("\n");

const names = {
  en: "English", ja: "Japanese (日本語)", zh: "Taiwan Mandarin", nan: "Taiwanese Hokkien",
  ko: "Korean", vi: "Vietnamese",
} as const;
type Reply = keyof typeof names;
export function liveLanguageHint(reply: Reply) {
  if (reply === "nan") return "Reply in natural Taiwanese Hokkien (台語) from the first word, including hotel details. Keep it for short follow-ups. No extra reply.";
  return "For the next reply use " + names[reply] + ". Do not start a reply just for this change. Follow subsequent clear speech.";
}

// Live sends fragments, not completed sentences. Keep ambiguous prefixes out of
// the display language decision, especially Han characters shared by Mandarin and Japanese.
export function liveReplyLanguage(text: string): Reply | null {
  const value = text.normalize("NFKC").trim().toLowerCase();
  const requested = requestedLanguage(value);
  if (requested) return requested;
  if (/^(?:英語|英語で|英語に)(?:お願いします|して|話して|答えて|してください)?[。！!？?]*$/u.test(value)) return "en";
  if (/^中国語で(?:お願いします|話して|答えて)?[。！!？?]*$/u.test(value)) return "zh";
  if (/^(?:我想|請|请|麻煩|麻烦)?(?:你|您)?(?:改用|改說|改说|用|說|说|講|讲|切換至|切換到)$/u.test(value)) return null;
  if (/^(?:i['’]m|i am|my name|i['’]d like|i have|i need|i want|excuse me|good (?:morning|evening|afternoon)|can i|could i|is (?:it|there)|do you|hi|hello|help me|how much|nice to meet you|where is|is there|are there|i would|may i|we have|i booked|my booking|a room|one night|two (?:people|nights|rooms)|what['’]s)\b/iu.test(value)
      && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(value)) return "en";
  const reply = detectNuboGuestReplyLanguage(value);
  if (!reply || !Object.hasOwn(names, reply)) return null;
  if (reply === "zh" && !/[你您我他她請请幫帮嗎吗呢麼么們们這这哪幾几想謝谢]|有沒有|可以|要訂|入住|退房|停車|早餐|飯店|房間|房价|房價|中文|國語|華語|行李|好[的啊]|不用|需要|怎麼|什麼/u.test(value)) return null;
  return reply as Reply;
}

export function liveDisplayLanguage(reply: Reply): NuboKioskLanguage {
  return reply;
}

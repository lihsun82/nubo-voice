import { detectNuboGuestReplyLanguage, requestedLanguage, type NuboKioskLanguage } from "./nubo-spoken-language.ts";

const languageRules = [
  "The opening language is for the welcome ONLY. From the first guest utterance, answer in the guest's current language from the first word. Follow the audio directly, even if the guest starts during the welcome. Never wait for a text cue, announce a language change, repeat the welcome or restart a reply because of a caption.",
  "Re-evaluate EVERY turn immediately, even after a long Mandarin conversation. A standalone greeting in a different language is a complete turn. Switch on hearing it, without confirmation or a tool. Spoken audio wins over normalized Chinese captions. A silent language cue only describes the most recent phrase, never a new user turn.",
  "An explicit language request wins. Otherwise follow the latest clear speech, including a short introduction. A name, number, brand or filler alone does not switch languages.",
  "English in → natural American English only. 日本語には最初の一言から自然な敬語で答える。「こんにちは」→「こんにちは。ご用件をお伺いします。」 Mandarin → Taiwan Mandarin. Follow other languages too.",
  "Recognize Taiwanese Hokkien (台語／閩南語／Tâi-gí) by ear from the first phrase, even if captions use Mandarin characters. Reply in natural Taiwan Hokkien throughout, including prices and time. 「今仔日敢有空房？」→「恁幾位？欲蹛幾暝？」 Do not read Mandarin with a Taiwanese accent. Keep the last language for short numbers or names.",
  "國語後聽到こんにちは、こんばんは、おはよう，立刻用日語回禮。聽到 lí hó、tsia̍h-pá-buē、guá beh、敢有、今仔日，直接用台語接話。台語問候『食飽未？』可答『多謝關心，有啥物需要我鬥相共？』。聽到明確國語就切回國語。",
  "Use the same language for acknowledgements, follow-ups and tool results. Translate Chinese examples and hotel facts before speaking. Preserve names, dates, amounts and all booking rules.",
] as const;
export const LIVE_LANGUAGE_RULE = languageRules.join("\n");

// A selection before dialing is already a language request. Replace only
// the welcome-only default, keeping the existing rules for later switches.
export const LIVE_TAIGI_RULE = [
  "Guest selected Taiwanese Hokkien (臺灣台語／閩南語). Start directly in Tâi-gí (恁好 = Lín hó), with no English preface. Speak the entire greeting and replies in Tâi-gí. Never ask which language to use. Keep it through ambiguous speech and Mandarin-looking captions. Only switch for an explicit request, menu change or clearly spoken new language. Never repeat the welcome.",
  "旅客問『你會講台語無？』或『你會講台語嗎？』，直接用台語答『會啊，恁欲問啥物？』，整句攏講台語，毋通混國語。",
  ...languageRules.slice(1),
].join("\n");

// GPT-Live owns turn taking. These are conversational targets, never a timeout
// that commits a partial utterance, sends a second response or cuts off audio.
export const LIVE_TURN_RULE = [
  "Backchannel policy: No filler while listening. Interruption policy: Yield to new speech. Delegation policy: Answer greetings and language switches directly. Use tools for verified information and actions as specified below.",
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
  // Keep the language of an explicit request through its question. Otherwise
  // prefer a new complete clause over stale text in a rolling caption.
  const clauses = value.split(/[。!?.！？、,，;；\n]+/u).map(t=>t.trim()).filter(Boolean);
  if (clauses.length>1) {
    for (let i=clauses.length-1;i>=0;i--) {
      const requested=requestedLanguage(clauses[i]);
      if(requested) return requested;
    }
    const last=clauses.at(-1)!;
    const latest=detectPhrase(last);
    if (latest && (latest!=="zh" || /[。!?！？]/u.test(value) || /^(?:請問|你好|您好|我想)/u.test(last) ||
        !clauses.slice(0,-1).some(c=>detectPhrase(c)==="nan"))) return latest;
  }
  // ASR sometimes emits the next greeting without punctuation.
  const tail=value.match(/(?:こんにちは|こんばんは|おはよう(?:ございます)?|안녕하세요|xin chào|(?<![a-z])hello|你好|您好|食飽未|呷飽未)[!。?.？]*$/iu);
  if (tail && tail.index) {
    const before = value.slice(0,tail.index);
    if (/怎麼說|如何說|翻譯|怎麼講|[「『“"]|[用講說]$/u.test(before)) return detectPhrase(before);
    return detectPhrase(tail[0]);
  }
  return detectPhrase(value);
}

function detectPhrase(value: string): Reply | null {
  const requested = requestedLanguage(value);
  if (requested) return requested;
  if (/^(?:請|请|麻煩|麻烦)?(?:你|您)?(?:用|講|讲|改用|切換到)(?:[台臺]語|台语|閩南語|闽南语|[台臺]灣話)(?:回答|講|說|回覆)/u.test(value)) return "nan";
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

// A brief rolling window independent of the dashboard and tool flush timers.
// Never put transcript text into a model event. A hint is advisory and only
// sent when an unambiguous language changes before the next response.
export function liveLanguageTracker(initial: Reply) {
  let current: Reply | null = initial;
  let manualTaigi = initial === "nan";
  let phrase = "";
  let last = -Infinity, outputEnd = -Infinity;
  const ids = new Set<string>();
  const clear = () => { phrase = ""; };
  return {
    select(choice: Reply | "auto") {
      current = choice === "auto" ? null : choice;
      manualTaigi = choice === "nan";
      clear();
    },
    output(end: number) {
      if (Number.isFinite(end) && end > outputEnd) {
        outputEnd = end;
        if (end >= last) clear();
      }
    },
    input(delta: string, start: number, end: number, id?: string): Reply | null {
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start ||
          end <= outputEnd || end < last || !delta || delta.length > 1024) return null;
      if (id) {
        if (ids.has(id)) return null;
        ids.add(id);
        if (ids.size > 128) ids.delete(ids.values().next().value!);
      }
      if (start-last > 540 || /[.。！？!?]\s*$/u.test(phrase)) clear();
      last = end;
      phrase = (phrase+delta).slice(-160);
      const next = liveReplyLanguage(phrase);
      if (!next || next === current) return null;
      const compact=phrase.normalize("NFKC").trim().toLowerCase();
      const explicit=requestedLanguage(compact);
      if (!explicit) {
        // A name, a borrowed hotel term, or an isolated syllable is not a switch.
        if (next==="ja" && !/[ぁ-んァ-ヶー]{2}|予約|宿泊|部屋|おは|日本語|konnichiwa|arigatou|ohayou|sumimasen|onegaishimasu/u.test(compact)) return null;
        if (next==="ko" && !/[가-힣]{2}/u.test(compact)) return null;
        if (next==="en" && !/\s|\b(?:hello|hi|thanks|help)\b/u.test(compact)) return null;
        if (next==="zh") {
          if (!/你好|您好|請問|请问|謝謝|谢谢|我想|我要|請幫|我需要|我有|你們|你们|國語|普通話|可以嗎|怎麼|什么|什麼|幾點|幾位|[嗎吗呢？?]/u.test(compact)) return null;
          if (current==="nan" && (manualTaigi || !/請問|请问|我想|我要|我需要|你們|你们|[嗎吗]|怎麼|什么|什麼/u.test(compact))) return null;
        }
        if (/翻譯|翻译|怎麼說|怎麼講|[「『“"]|\b(?:translate|how do you say)\b/iu.test(compact)) return null;
      }
      manualTaigi=false;
      current=next;
      return next;
    },
  };
}

export function liveLanguageContext(reply: Reply) {
  return "Current guest language cue: "+names[reply]+". For this turn only. Clear speech or an explicit request takes priority.";
}

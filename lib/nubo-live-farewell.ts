// Match the guest's language independently of the kiosk's selected language.
const QUIET_MS = 1200;
const MAX_AGE_MS = 7000;
const LIMIT = 160;

function compact(text: string) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[\s,.!。，、~…،۔।\-‐‑–—]+/gu, "")
    .replace(/’/g, "'").replace(/没/g, "沒").replace(/见/g, "見").replace(/谢/g, "謝");
}

// Keep greetings, thanks alone and ambiguous fragments out of the local list.
const closings = [
  "沒事了", "沒別的事了", "沒有其他事了", "沒其他事了", "沒問題了", "再見", "再會", "再会",
  "掰掰", "拜拜", "拜掰", "掰拜", "無代誌", "無代誌矣", "無代誌啊", "無代誌了", "沒代誌了",
  "無代志矣", "無代志了", "bô tāi-tsì--ah", "chài-kiàn", "冇事喇", "冇嘢喇", "拜拜晒",
  "bye bye", "goodbye", "see you", "see you later", "that's it", "that's all", "that is all",
  "nothing else", "nothing more", "I don't need anything else", "that's all I need",
  "さようなら", "さよなら", "バイバイ", "じゃあね", "じゃね", "またね", "失礼します",
  "もう大丈夫です", "もういいです", "もう用はありません", "もうありません", "以上です",
  "안녕히 계세요", "안녕히 가세요", "바이바이", "이제 됐어요", "이제 괜찮아요", "더 이상 없어요",
  "tạm biệt", "hẹn gặp lại", "hết rồi", "không còn gì nữa", "không cần gì nữa", "không có gì nữa",
  "ลาก่อน", "บ๊ายบาย", "ไม่มีอะไรแล้ว", "sampai jumpa", "selamat tinggal", "tidak ada lagi",
  "adiós", "hasta luego", "eso es todo", "nada más", "au revoir", "c'est tout", "rien d'autre",
  "auf Wiedersehen", "tschüss", "das ist alles", "arrivederci", "è tutto", "tchau", "até logo",
  "до свидания", "пока пока", "مع السلامة", "إلى اللقاء", "الوداع", "अलविदा", "बस इतना ही",
  "tot ziens", "再見啦", "paalam", "güle güle", "hoşça kal", "do widzenia", "αντίο",
].map(compact).sort((a, b) => b.length - a.length);

const thanks = /^(?:謝謝你?|多謝|感謝|thanks|thankyou(?:verymuch)?|ありがとうございます|ありがとうございました|감사합니다|고맙습니다|cảmơn(?:bạn)?|ขอบคุณ|terimakasih|gracias|merci|danke|grazie|obrigad[oa])/u;
const ending = /^(?:了|囉|喔|啦|哦|啊|นะครับ|นะคะ|ครับ|ค่ะ|นะ|ạ|nhé)/u;

export function isLiveFarewell(text: string): boolean {
  if (!text || text.length > LIMIT) return false;
  let rest = compact(text).replace(/^(?:嗯|好的|好啦|好喔|好啊|好|okay|ok|alright|well|dạ|vâng|はい|네)/u, "");
  rest = rest.replace(thanks, "").replace(/^(?:那我?|我)/u, "");
  // Accept combinations such as "that's all, thank you, bye bye".
  for (let i = 0; i < 3; i++) {
    const match = closings.find(value => rest.startsWith(value));
    if (!match) return false;
    rest = rest.slice(match.length).replace(ending, "").replace(thanks, "").replace(ending, "");
    if (!rest) return true;
  }
  return false;
}

// One gate per call. A delegated intent may arrive after the quiet period.
// Never accept an assistant's goodbye, an old result or a quoted substring.
export function createLiveFarewellGate(hangUp: () => void) {
  let phrase = "";
  let lastAt = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: ((ok: boolean) => void) | undefined;

  function cancel() {
    clearTimeout(timer);
    pending?.(false);
    pending = undefined;
  }
  function dispose() {
    disposed = true;
    phrase = "";
    cancel();
  }
  function close() {
    if (disposed) return;
    pending?.(true);
    pending = undefined;
    dispose();
    hangUp();
  }
  return {
    input(delta: string) {
      if (disposed || !delta) return;
      cancel();
      const now = Date.now();
      if (now - lastAt >= QUIET_MS) phrase = "";
      lastAt = now;
      phrase = (phrase + delta).slice(0, LIMIT + 1);
      if (isLiveFarewell(phrase)) timer = setTimeout(close, QUIET_MS);
    },
    async confirm(utterance: unknown) {
      const age = Date.now() - lastAt;
      if (disposed || pending || age < 0 || age > MAX_AGE_MS || phrase.length > LIMIT ||
          typeof utterance !== "string" || utterance.length > LIMIT) return false;
      const guest = compact(phrase);
      if (!guest || guest !== compact(utterance) || /[?？؟¿「」『』“”"«»]|(?:嗎|吗|怎麼說|怎么说|翻譯|翻译|還沒說|不要掛|還想問|還要問)|^(?:howdo|whatdoes|don't|donot|translate)/u.test(guest)) return false;
      clearTimeout(timer);
      if (age >= QUIET_MS) {
        close();
        return true;
      }
      return new Promise<boolean>(resolve => {
        pending = resolve;
        timer = setTimeout(close, QUIET_MS - age);
      });
    },
    dispose,
  };
}

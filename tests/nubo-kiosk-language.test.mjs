import assert from "node:assert/strict";
import test from "node:test";
import {
  NUBO_KIOSK_GREETINGS,
  checkNuboEnglishReply,
  checkNuboMandarinReply,
  detectNuboGuestReplyLanguage,
  detectNuboGuestSpeechLanguage,
  getNuboGuestSpeechLanguage,
  reportNuboKioskSpeech,
  resetNuboKioskLanguage,
  selectNuboKioskLanguage,
} from "../lib/nubo-kiosk-language.ts";
import { formatNuboGuestLanguage } from "../lib/nubo-guest-language.ts";

test("only Taiwanese starts with 恁好 and all other greetings keep their approved opening", () => {
  assert.equal(NUBO_KIOSK_GREETINGS.zh, "Hello~歡迎新寶智慧酒店，我是你的智慧管家NUBO");
  const {nan, ...other} = NUBO_KIOSK_GREETINGS;
  assert.equal(nan, "恁好，歡迎來新寶智慧酒店，我是恁的智慧管家 NUBO。");
  for (const greeting of Object.values(other)) {
    assert.match(greeting, /^Hello\b/u);
    assert.doesNotMatch(greeting, /您好|こんにちは|안녕하세요|Xin chào/u);
  }
});

test("Japanese speech takes over a manually selected welcome language", () => {
  resetNuboKioskLanguage();
  selectNuboKioskLanguage("zh");
  assert.equal(reportNuboKioskSpeech("はい。", "zh-TW"), true);
  assert.equal(reportNuboKioskSpeech("受付"), false);
  assert.equal(reportNuboKioskSpeech("房價"), true);
});

test("explicit speech requests change the visible language without waiting for another utterance", () => {
  resetNuboKioskLanguage();
  assert.equal(reportNuboKioskSpeech("请用日语回答。"), true);
  assert.equal(reportNuboKioskSpeech("日本語でお願いします。"), false);
  assert.equal(reportNuboKioskSpeech("Could you reply in Vietnamese?"), true);
  assert.equal(reportNuboKioskSpeech("Cảm ơn."), false);
  assert.equal(reportNuboKioskSpeech("LINE"), false);
});

test("locale metadata recognizes Japanese even when the transcript is romanized", () => {
  resetNuboKioskLanguage();
  assert.equal(reportNuboKioskSpeech("onamae?", "jpn"), true);
  assert.equal(reportNuboKioskSpeech("電話番号"), false);
  assert.equal(reportNuboKioskSpeech("How much is a room?"), true);
});

test("staff notification language follows the actual speaker, independently of the greeting selection", () => {
  resetNuboKioskLanguage();
  selectNuboKioskLanguage("ja");
  assert.equal(getNuboGuestSpeechLanguage(), null);
  reportNuboKioskSpeech("호텔에 체크인하고 싶어요.", "kor");
  assert.equal(formatNuboGuestLanguage(getNuboGuestSpeechLanguage()), "韓文");
  reportNuboKioskSpeech("日文也可以嗎？");
  assert.equal(formatNuboGuestLanguage(getNuboGuestSpeechLanguage()), "中文");
  assert.equal(detectNuboGuestSpeechLanguage("請用日文回答"), "zh");
  assert.equal(detectNuboGuestSpeechLanguage("我欲歇睏三點鐘。", "zh-TW"), "nan");
  resetNuboKioskLanguage();
  assert.equal(getNuboGuestSpeechLanguage(), null);
});

test("staff labels accept language aliases and reject arbitrary text", () => {
  assert.equal(formatNuboGuestLanguage("jpn-JP"), "日文");
  assert.equal(formatNuboGuestLanguage("vi_VN"), "越南文");
  assert.equal(formatNuboGuestLanguage("fr-FR"), "法文");
  assert.equal(formatNuboGuestLanguage("ja\n任意訊息"), "未辨識");
});

test("the latest clear speech or explicit request selects the spoken reply language", () => {
  assert.equal(detectNuboGuestReplyLanguage("我欲歇睏三點鐘。", "cmn"), "nan");
  assert.equal(detectNuboGuestReplyLanguage("Could I book a room for tonight?", "zh-TW"), "en");
  assert.equal(detectNuboGuestReplyLanguage("English, please."), "en");
  assert.equal(detectNuboGuestReplyLanguage("您好，請用英文回答。請問有早餐嗎？", "zh"), "en");
  assert.equal(detectNuboGuestReplyLanguage("你可以講台語嗎？"), "nan");
  assert.equal(detectNuboGuestReplyLanguage("請問幾點退房？"), "zh");
});

test("English playback waits for clear words and rejects Mandarin and Taiwanese output", () => {
  assert.equal(checkNuboEnglishReply("Sure,", false), "waiting");
  assert.equal(checkNuboEnglishReply("This hotel does ", false), "match");
  assert.equal(checkNuboEnglishReply("Yes.", true), "match");
  assert.equal(checkNuboEnglishReply("我來共你查一下。", true), "mismatch");
  assert.equal(checkNuboEnglishReply("Okay, 我幫您查一下。", false), "mismatch");
  assert.equal(checkNuboEnglishReply("我先幫您查一下。", true), "mismatch");
  assert.equal(checkNuboEnglishReply("", true), "waiting");
});

test("Mandarin speech stays Mandarin when the transcript provider labels it Hokkien", () => {
  assert.equal(detectNuboGuestSpeechLanguage("請問你們有提供早餐嗎？", "nan-TW"), "zh");
  assert.equal(detectNuboGuestReplyLanguage("我沒有說台語，請問幾點退房？", "nan"), "zh");
  assert.equal(detectNuboGuestReplyLanguage("我欲佇遮訂一間房間。", "nan"), "nan");
  assert.equal(detectNuboGuestReplyLanguage("請用臺灣台語回答", "zh-TW"), "nan");
  assert.equal(detectNuboGuestReplyLanguage("請用臺灣國語回答", "nan"), "zh");
  assert.equal(detectNuboGuestReplyLanguage("拍謝，我想訂房", "nan"), "zh");
});

test("Mandarin playback rejects a Hokkien reply and can play a corrected answer", () => {
  assert.equal(checkNuboMandarinReply("", false), "waiting");
  assert.equal(checkNuboMandarinReply("我來共你查一下。", false), "mismatch");
  assert.equal(checkNuboMandarinReply("有空房。", false, "nan-TW"), "mismatch");
  assert.equal(checkNuboMandarinReply("我幫您查一下。", false), "match");
});

test("Taiwanese has an independent voice label, traditional text, automatic reset and explicit overrides", async () => {
  const { getNuboKioskLanguage: current, NUBO_KIOSK_LANGUAGES } = await import("../lib/nubo-kiosk-language.ts");
  resetNuboKioskLanguage();
  assert.deepEqual(NUBO_KIOSK_LANGUAGES.map(x=>x[0]),["zh","nan","en","ja","ko","vi"]);
  reportNuboKioskSpeech("欲蹛兩暝");
  assert.deepEqual(current(),{voiceLanguage:"nan",language:"zh",preference:"auto"});
  reportNuboKioskSpeech("201");
  assert.equal(current().voiceLanguage,"nan");
  reportNuboKioskSpeech("請問附近有停車場嗎？");
  assert.equal(current().voiceLanguage,"zh");
  selectNuboKioskLanguage("nan");
  reportNuboKioskSpeech("房間多少錢？");
  assert.equal(current().voiceLanguage,"nan");
  reportNuboKioskSpeech("請用國語回答");
  assert.equal(current().voiceLanguage,"zh");
  selectNuboKioskLanguage("nan");
  reportNuboKioskSpeech("Hello");
  assert.equal(current().voiceLanguage,"en");
  resetNuboKioskLanguage();
  assert.equal(current().preference,"auto");
  assert.equal(current().voiceLanguage,"zh");
});

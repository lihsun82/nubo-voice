"use client";

import { useSyncExternalStore } from "react";
import { detectNuboGuestSpeechLanguage, detectSpokenLanguage, type NuboKioskLanguage } from "./nubo-spoken-language.ts";
export { NUBO_KIOSK_LANGUAGES, checkNuboEnglishReply, checkNuboMandarinReply,
  detectNuboGuestReplyLanguage, detectNuboGuestSpeechLanguage, type NuboKioskLanguage } from "./nubo-spoken-language.ts";

type LanguagePreference = NuboKioskLanguage | "auto";

export const NUBO_KIOSK_LOCALES: Record<NuboKioskLanguage, string> = {
  zh: "zh-Hant-TW", en: "en", ja: "ja", ko: "ko", vi: "vi-VN",
};

// These captions match the fixed recordings used at call start.
export const NUBO_KIOSK_GREETINGS: Record<NuboKioskLanguage, string> = {
  zh: "Hello~歡迎新寶智慧酒店，我是你的智慧管家NUBO",
  en: "Hello, welcome to AINUBO Smart Hotel. I'm NUBO, your AI concierge.",
  ja: "Hello、AINUBOスマートホテルへようこそ。AIコンシェルジュのヌーボです。",
  ko: "Hello, 아이누보 스마트 호텔에 오신 것을 환영합니다. 저는 AI 컨시어지 누보입니다.",
  vi: "Hello, chào mừng quý khách đến với khách sạn thông minh AINUBO. Tôi là NUBO, trợ lý thông minh của quý khách.",
};

// ASR can still hear the loudspeaker on an open kiosk. Compare only the
// first turn with the welcome actually played, allowing small ASR variations.
export function isNuboOpeningEcho(text: string, language: NuboKioskLanguage) {
  const tokens = (value: string) => value.normalize("NFKC").toLowerCase()
    .replace(/欢/gu, "歡").replace(/宝/gu, "寶")
    .match(/[a-z\p{M}\u00c0-\u024f]+|[\p{L}\p{N}]/gu) ?? [];
  const heard = tokens(text);
  const welcome = tokens(NUBO_KIOSK_GREETINGS[language]);
  if (heard.length < 3 || heard.length > welcome.length + 2 || /[?？]/u.test(text)) return false;
  // Match a contiguous portion of the welcome. Count ASR insertions,
  // omissions and substitutions; additional guest words must pass through.
  const tolerance = heard.length >= 9 ? 2 : heard.length >= 5 ? 1 : 0;
  let previous = new Array<number>(welcome.length + 1).fill(0);
  for (let i = 0; i < heard.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < welcome.length; j++) {
      row.push(Math.min(previous[j + 1] + 1, row[j] + 1, previous[j] + Number(heard[i] !== welcome[j])));
    }
    previous = row;
  }
  return Math.min(...previous) <= tolerance;
}

type Snapshot = { language: NuboKioskLanguage; preference: LanguagePreference };
const initial: Snapshot = { language: "zh", preference: "auto" };
const listeners = new Set<() => void>();
let snapshot = initial;
let spokenLanguage: NuboKioskLanguage = "zh";
let guestSpeechLanguage: string | null = null;

export function getNuboGuestSpeechLanguage() {
  return guestSpeechLanguage;
}

export function clearNuboGuestSpeechLanguage() {
  guestSpeechLanguage = null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function updatePreference(preference: LanguagePreference) {
  const language = preference === "auto" ? spokenLanguage : preference;
  if (snapshot.language === language && snapshot.preference === preference) return;
  snapshot = { language, preference };
  listeners.forEach((listener) => listener());
}

export function reportNuboKioskSpeech(text: string, languageCode?: unknown, reply?: NuboKioskLanguage) {
  guestSpeechLanguage = detectNuboGuestSpeechLanguage(text, languageCode) ?? reply ?? guestSpeechLanguage;
  const next = reply ?? detectSpokenLanguage(text, languageCode);
  if (!next) return false;
  const current = snapshot.language;
  spokenLanguage = next;
  // A new spoken language takes over from the welcome screen's manual selection.
  updatePreference(current !== next ? "auto" : snapshot.preference);
  return snapshot.language !== current;
}

export function selectNuboKioskLanguage(preference: LanguagePreference) {
  updatePreference(preference);
}

export function resetNuboKioskLanguage() {
  clearNuboGuestSpeechLanguage();
  spokenLanguage = "zh";
  updatePreference("auto");
}

export function useNuboKioskLanguage() {
  return useSyncExternalStore(subscribe, () => snapshot, () => initial);
}

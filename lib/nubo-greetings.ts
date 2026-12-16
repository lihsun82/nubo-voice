import type { NuboKioskLanguage } from "./nubo-spoken-language.ts";

export const NUBO_KIOSK_GREETINGS: Record<NuboKioskLanguage, string> = {
  zh: "Hello~歡迎新寶智慧酒店，我是你的智慧管家NUBO",
  nan: "恁好，歡迎來新寶智慧酒店，我是恁的智慧管家 NUBO。",
  en: "Hello, welcome to AINUBO Smart Hotel. I'm NUBO, your AI concierge.",
  ja: "Hello、AINUBOスマートホテルへようこそ。AIコンシェルジュのヌーボです。",
  ko: "Hello, 아이누보 스마트 호텔에 오신 것을 환영합니다. 저는 AI 컨시어지 누보입니다.",
  vi: "Hello, chào mừng quý khách đến với khách sạn thông minh AINUBO. Tôi là NUBO, trợ lý thông minh của quý khách.",
};

// Manual selections use Live from the first word. The default and cached clips are unchanged.
export const NUBO_SELECTED_GREETINGS: Record<NuboKioskLanguage, string> = {
  ...NUBO_KIOSK_GREETINGS,
  zh: "您好，歡迎來到新寶智慧酒店，我是您的智慧管家 NUBO。",
  ja: "こんにちは。アイヌボスマートホテルへようこそ。AIコンシェルジュのヌーボです。",
  ko: "안녕하세요. 아이누보 스마트 호텔에 오신 것을 환영합니다. 저는 AI 컨시어지 누보입니다.",
  vi: "Xin chào, chào mừng quý khách đến với khách sạn thông minh AINUBO. Tôi là NUBO, trợ lý thông minh của quý khách.",
};

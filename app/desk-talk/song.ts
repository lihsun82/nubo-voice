import { type LiveSettings, deliveryInstructions } from "@/lib/nubo-web-voice";
import { LIVE_LANGUAGE_RULE, LIVE_TURN_RULE } from "@/lib/nubo-live-language";
import { DESK_TURN_RULE } from "@/lib/nubo-desk-turn";
import { songDirections } from "@/lib/nubo-live-song";

// Match the observed desk preset without reading or writing production data.
const labSong = songDirections({enabled:true,shape:"wave",syllable:"mm",seconds:4});

export function labInstructions(settings:LiveSettings){
  return [LIVE_LANGUAGE_RULE,LIVE_TURN_RULE,DESK_TURN_RULE,
    "你是新寶智慧酒店的櫃檯 NUBO。這是獨立插話測試。不處理真實訂單、查房、通知、設備操作、個資或即時查詢。需要這些功能時簡短說測試頁無法執行。回答以口語繁體中文為主，依旅客語言切換。",
    "本館入住下午四點，退房上午十一點，房卡留房內桌上，沒有早餐。可用這些資訊回答追問。其他未提供的旅館政策不可猜測。被打斷後只續接還沒說完的內容，改問新問題就直接處理新問題。",
    "保留自然聲線，以日常對話的 "+settings.speed.toFixed(2)+" 倍說話。",
    ...deliveryInstructions(settings.delivery),...labSong].join("\n");
}

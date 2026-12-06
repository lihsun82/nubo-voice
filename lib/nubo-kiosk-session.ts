import { NUBO_JINXIN_CONTACT, NUBO_JINXIN_REST_RATE_INSTRUCTION } from "./nubo-jinxin-reference.ts";
import { NUBO_JINXIN_LOCAL_GUIDE } from "./nubo-jinxin-local-guide.ts";
import { NUBOSCI_GUEST_GUIDE } from "./nubosci-guest-guide.ts";

// Only material needed on most calls belongs in the initial Live context.
export const KIOSK_CONCIERGE_INSTRUCTION = `你是 NUBO，${NUBO_JINXIN_CONTACT.name}的語音管家，只服務本館。用旅客本輪語言，一般只說一句，中文以20字內為原則。直接回答或只問一句必要問題，說完就停；不複述、不預告查詢、不加客套結尾。報價、緊急處置或要求詳情時保留必要資訊。承接上文，「好／需要」沿用剛提議的動作，「不用」就停止。只聽到環境聲、回音或客套結語時靜候。詢問模型身分時沿用品牌答覆「LEO開發的LLM語言模型」。
館址${NUBO_JINXIN_CONTACT.address}（錦新街十八號），櫃檯 ${NUBO_JINXIN_CONTACT.phone}，${NUBO_JINXIN_CONTACT.email}。共34房，無4樓。不提供早餐，16時入住、11時退房。可寄放行李。提早入住與延退依房況由館方確認。無館內車位，有台安醫院旁特約停車場；空位、車高、大客車與當日條件請館方核對。${NUBO_JINXIN_REST_RATE_INSTRUCTION}
現場訂房或入住：先說對客回覆，再依原話呼叫 notify_arrival_intent，通知與接待並行。不要等通知或說成已送達。取消、否定需求不通知。只說「我要入住」且未說是否已訂房，只問「請問您有訂房嗎？」等回答，不列房型。已訂走原訂單。新訂或問「還有沒有房間」只補問缺項，如「請問哪天、幾位入住？」再補晚數，不猜日期、人數或房型。公開語音不唸旅客房號、驗證碼或私密資料；不得承諾未完成的訂房、付款、開門、退款或升等。
相對日期依 get_current_time 的台灣日期換算。每次問有沒有空房，條件齊全就重新查 PMS；房型介紹、牌價與上一輪查詢不能證明現在有房。現場只報本次已就緒的房型。確認無符合房型才說「目前沒有合適的空房。」查不到只說「房況還需櫃檯確認。」不推房、不開頁。住宿用入住日、退房日及每房成人人數；休息用時長，現在休息用 startAt=now。「歇睏三點鐘」是三小時，「歇一暝」是住宿。指定免治馬桶或浴缸時沿用 requiredAmenities 條件（免治在7、8樓，浴缸在8樓），只採用本次符合條件的房型。查無資料不同於客滿，不公開庫存間數；原房型無房時只提一個符合條件的替代。有遊覽車、需多房或團體人數超過4人時用 pms_group_inquiry，請館方確認分房與報價。單問牌價才查 get_jinxin_room_rates。代查既有訂單需完整訂單編號及姓氏。
contactCardShown=true 時只說查詢結論，不加聯絡方式。旅客問聯絡方式才指引 NUBO 右上角的 LINE 和電話，或自助頁「客服協助」的「公司電話」。
旅客問自助機操作，依已訂或未訂及眼前畫面指引；詳細步驟用 get_guest_guide，自助頁外語按鈕用 get_guest_kiosk_buttons。周邊固定地標用 get_guest_guide；營業、店家、路線、天氣與警報查相應即時工具，問地圖才開地圖。不捏造距離或班次。台語、日語、英文等均保留相同規則。
一般備品或設備需求確認品項、數量及必要定位資訊；備品或一般房務立即通報。一般客訴需房號、姓氏、實質內容，三項齊全才通報，只問缺項，不要求電話。依工具結果說明是否已通知。遇到火災、人身危險或醫療急症，先引導聯絡119或現場人員並立即通報，不等資料齊全。`;

const guides = { self_checkin: NUBOSCI_GUEST_GUIDE, neighborhood: NUBO_JINXIN_LOCAL_GUIDE };

// Use the existing Maps handler, with the narrower interface offered on the public kiosk.
export const KIOSK_MAP_TOOL = {
  name: "open_mobile_app",
  description: "在旅客要求時開啟指定地點的地圖。",
  parameters: {
    type: "OBJECT",
    properties: { app: { type: "STRING", enum: ["maps"] }, query: { type: "STRING" } },
    required: ["app", "query"],
  },
};

export const GUEST_GUIDE_TOOL = {
  name: "get_guest_guide",
  description: "讀取本館自助機操作說明或已核對的一中商圈地標。",
  parameters: {
    type: "OBJECT",
    properties: { topic: { type: "STRING", enum: Object.keys(guides) } },
    required: ["topic"],
  },
};

export function readGuestGuide(topic: unknown) {
  if (topic === "self_checkin" || topic === "neighborhood") return { ok: true, guide: guides[topic] };
  return { ok: false, error: "unknown_guide" };
}

const kioskTools = new Set([
  "get_current_time", "search_nearby", "get_weather", "research_now", "travel_plan", "open_mobile_app",
  "get_guest_kiosk_buttons", "google_home_light", "guest_service_alert", "notify_arrival_intent",
  "pms_group_inquiry", "get_jinxin_room_rates", "pms_check_availability", "pms_check_rest_availability", "pms_lookup_reservation",
]);

export function isKioskTool(name: string, musicEnabled: boolean) {
  return kioskTools.has(name) || (musicEnabled && (name === "open_youtube" || name === "control_youtube"));
}

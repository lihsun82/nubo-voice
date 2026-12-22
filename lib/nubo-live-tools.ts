import { ROOM_PHOTO_TOOL } from "./nubo-room-photos.ts";
import { BOOKING_HANDOFF_TOOL } from "./nubo-booking-handoff.ts";
import { GUEST_GUIDE_TOOL, KIOSK_MAP_TOOL } from "./nubo-kiosk-session.ts";

const text = { type: "string" };
const number = { type: "number" };
const dates = { checkIn: text, checkOut: text, adults: number };
const preference = {
  requiredAmenities: { type: "array", items: { type: "string", enum: ["bidet", "bathtub"] } },
  navigation: { type: "string", enum: ["after_quote", "information_only"] },
};

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[] = []) {
  return { type: "function", name, description, strict: false,
    parameters: { type: "object", properties, required, additionalProperties: false } };
}

// Share the same allowlist with the browser. No staff, email or desktop actions.
export function webVoiceTools(room: { lightEnabled: boolean; weatherEnabled: boolean; musicEnabled?: boolean } | null,desk=false) {
  return [
    ...(desk&&!room?[tool("desk_lunar_calendar","台灣農曆國曆互查、節氣、冬至習俗、黃曆出行動土宜忌、財神方位、每日星座建議。星座問題另填 sign，例如獅子座，使用繁體中文。今天 offset=0，明天 1，昨天 -1。國曆用 solar、農曆用 lunar，格式 YYYY-MM-DD，閏月另加 leap=true。三種輸入擇一。",{solar:text,lunar:text,sign:text,leap:{type:"boolean"},offset:{type:"integer"}})]:[]),
    tool("end_voice_call", "Only for a final goodbye or no more needs in any language. Copy the entire latest guest utterance verbatim. Never for a question, quote, translation, further request or assistant speech.",
      { utterance: text }, ["utterance"]),
    tool("get_current_time", "查詢台灣現在時間與日期。", {}),
    tool("get_jinxin_room_rates", "查房型與參考牌價，不能當作即時空房。", { date: text, roomCode: text }),
    tool("pms_check_availability", "每次訂房查詢都須查 PMS。checkIn 用台灣日期 YYYY-MM-DD，adults 為每房成人數。提供 checkOut 或 nights，缺少先問，不猜一晚。roomCode 僅限明確指定房型。",
      { ...dates, ...preference, nights: { type: "integer", minimum: 1 }, roomCode: text }, ["checkIn", "adults"]),
    tool("pms_check_rest_availability", "即時查休息。startAt 用 now 或含台灣時區的完整時間。",
      { startAt: text, durationMinutes: number, ...preference }, ["durationMinutes"]),
    tool("pms_lookup_reservation", "用本人提供的訂單編號和姓氏核對訂單。", { bookingReference: text, surname: text }, ["bookingReference", "surname"]),
    tool("pms_group_inquiry", "團體或多房接待引導，不保證庫存。", {
      ...dates, children: number, coachCount: number, childAges: { type: "array", items: number }, nights: number,
    }),
    tool(BOOKING_HANDOFF_TOOL.name, BOOKING_HANDOFF_TOOL.description, {
      purpose: { type: "string", enum: BOOKING_HANDOFF_TOOL.parameters.properties.purpose.enum }, roomCode: text,
    }, ["purpose"]),
    tool(ROOM_PHOTO_TOOL.name, ROOM_PHOTO_TOOL.description, { roomCode: text }),
    tool(GUEST_GUIDE_TOOL.name, GUEST_GUIDE_TOOL.description, {
      topic: { type: "string", enum: ["self_checkin", "neighborhood", "technology"] },
    }, ["topic"]),
    tool("get_guest_kiosk_buttons", "查自助機指定語言的畫面按鍵。", {
      language: { type: "string", enum: ["zh-TW", "en", "ja", "ko", "vi", "id", "th", "zh-CN"] },
    }, ["language"]),
    tool("search_nearby", "每次詢問周邊美食都查地圖並列出店家。附近指台中市北區一中商圈。query 傳餐飲種類或美食餐廳，保留飲食偏好。", { query: text, location: text }, ["query"]),
    tool("research_now", "查公開事實。職位、人事、選舉、指定年月與追問，即使只有「明年一月台中市長」也要先查。把前文和更正合併成可獨立搜尋的問題，不得以現任替代指定時間。凡詢問目前／最近發生的國際與台灣事件、世界局勢、政治經濟、政府政策、公司人事、產業鏈、AI與科技、半導體、能源、金融、醫療、旅遊文化，或任何產業的趨勢、走向、前景與近期變化，都必須使用；即使沒有說「最新」或「幫我搜尋」也要查。台語與口語先正規化成標準搜尋詞，保留地名、人物、公司與時間。查證官方／原始資料及可靠媒體，趨勢盡量交叉核對兩個獨立來源；區分事實與推論，不可用模型記憶猜測。", { question: text }, ["question"]),
    tool("travel_plan", "依旅客資料規劃行程。", { origin: text, destination: text, departureDate: text,
      returnDate: text, travelers: number, budget: text, preferences: text },
      ["origin", "destination", "departureDate", "returnDate", "travelers", "budget"]),
    tool(KIOSK_MAP_TOOL.name, KIOSK_MAP_TOOL.description, {
      app: { type: "string", enum: ["maps"] }, query: text,
    }, ["app", "query"]),
    tool("guest_service_alert", "確認需求後通知值班人員。不得猜測內容，取消或否定時不送出。",
      { ...(room ? {} : { roomNumber: text }), surname: text, contact: text, issue: text }, ["issue"]),
    tool("notify_arrival_intent", "僅在明確表達到店意圖時依原話通知一次。", {
      intent: { type: "string", enum: ["checkin", "booking", "lodging"] }, transcript: text,
    }, ["intent", "transcript"]),
    ...(!room || room.weatherEnabled ? [tool("get_weather", "查天氣。", { location: text })] : []),
    ...(room?.musicEnabled ? [
      tool("open_youtube", "只用於指定歌曲、歌手、曲風或影片的點播或換歌。query 不傳個資。續播或未指定曲目的換歌用 control_youtube。",
        { query: text }, ["query"]),
      tool("control_youtube", "控制本房 YouTube。繼續播放音樂、接著播用 resume（原曲原位置）。換一首、換歌、下一首用 next。暫停用 pause，停止用 stop。續播或換歌成功後簡短確認。",
        { action: { type: "string", enum: ["pause", "resume", "next", "stop"] } }, ["action"]),
    ] : []),
    ...(room?.lightEnabled ? [tool("google_home_light", "只在旅客明確要求時控制本房已綁定的燈。開燈用 on，關燈用 off。每次只執行一次，等待結果。", {
      action: { type: "string", enum: ["on", "off"] },
    }, ["action"])] : []),
  ];
}

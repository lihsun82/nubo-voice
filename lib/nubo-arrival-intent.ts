export type NuboArrivalIntent = "checkin" | "booking" | "lodging";

const CHECK_IN_PATTERNS: RegExp[] = [
  /入住|入住房間|辦理入住|办理入住|登記入住|登记入住|住店/u,
  /\bcheck[ -]?in\b|\bchecking[ -]?in\b|\bcheck into (?:the )?hotel\b/iu,
  /チェックイン|宿泊手続き|入館手続き/u,
  /체크인|입실|숙박 수속/u,
  /เช็คอิน|เช็กอิน|เข้าพัก/u,
  /nhận phòng|làm thủ tục nhận phòng/iu,
  /daftar masuk|masuk kamar|masuk bilik/iu,
  /registrarse(?: en el hotel)?|registro de entrada|hacer el check.?in/iu,
  /enregistrement(?: à l.hôtel)?|arrivée à l.hôtel/iu,
  /einchecken|einchecken|anreise im hotel/iu,
  /fare il check.?in|registrazione in hotel/iu,
  /inchecken|inchecken bij het hotel/iu,
  /fazer (?:o )?check.?in|entrada no hotel/iu,
  /засел(?:иться|ение|яемся)|регистрация заезда/iu,
  /تسجيل الوصول|تسجيل الدخول إلى الفندق/u,
  /चेक[ -]?इन|होटल में प्रवेश/u,
  /giriş yapmak|otele giriş/iu,
  /mag.?check.?in|pag.?check.?in/iu,
];

const BOOKING_PATTERNS: RegExp[] = [
  /訂房|订房|訂(?:一|個|间|間)?房|订(?:一|个|间)?房|預訂房間|预订房间|預約房間|预约房间|訂酒店|订酒店/u,
  /\bbook(?:ing)?\s+(?:a\s+|the\s+)?(?:hotel\s+)?room\b|\bmake\s+(?:a\s+)?booking\b|\bbooking\b|\breserv(?:e|ation|ations)\b|\broom reservation\b/iu,
  /(?:部屋|ホテル|宿泊).{0,5}予約|予約.{0,5}(?:部屋|ホテル|宿泊)/u,
  /(?:객실|호텔|숙박).{0,5}예약|예약.{0,5}(?:객실|호텔|숙박)/u,
  /จองห้องพัก|จองโรงแรม/u,
  /đặt phòng|đặt khách sạn/iu,
  /pesan kamar|tempah bilik|tempah hotel/iu,
  /reservar (?:una )?habitación|reserva de habitación/iu,
  /réserver une chambre|réservation de chambre/iu,
  /zimmer buchen|zimmer reservieren|hotelzimmer buchen/iu,
  /prenotare una camera|prenotazione camera/iu,
  /quarto reservar|reservar (?:um )?quarto/iu,
  /забронировать номер|бронирование номера/iu,
  /حجز غرفة|حجز فندق/u,
  /कमरा बुक|कमरे की बुकिंग/u,
  /oda rezervasyonu|oda ayırtmak/iu,
];

const LODGING_PATTERNS: RegExp[] = [
  /(?:我要|我想|想要|需要|打算|準備|准备|可以|能不能).{0,8}(?:住宿|住一晚|住幾晚|住几晚)/u,
  /(?:住宿|住一晚).{0,6}(?:有沒有|有没有|可以嗎|可以吗|怎麼辦|怎么办)/u,
  /\b(?:i|we) (?:want|need|would like) to stay\b|\blooking for (?:a place|somewhere) to stay\b/iu,
];

const CANCELLATION_PATTERNS: RegExp[] = [
  /取消.{0,8}(?:入住|住宿|訂房|订房|預訂|预订|預約|预约)|不(?:想|要|用|打算).{0,6}(?:入住|住宿|訂房|订房)/u,
  /\b(?:cancel|cancellation|cancelar|annuler|stornieren|annuleren)\b/iu,
  /キャンセル|취소|ยกเลิก|hủy|huỷ|batalkan|отмен|إلغاء|रद्द/u,
];

// The live transcript can contain simplified characters, CJK word spacing,
// or two repetitions of the same short request in a single breath.
const plainBookingRequest = /^(?:(?:您好|你好|請問|请问)?(?:我(?:們|们)?(?:想要?|要|需要)|(?:請|请)?[幫帮]我)(?:[預预]?[訂订定])(?:一[間间])?房(?:[間间])?){1,2}$/u;

export function isPlainBookingRequest(words: string) {
  return plainBookingRequest.test(words.normalize("NFKC").replace(/[\s\p{P}]/gu, ""));
}

// Only a standalone request gets the local Mandarin acknowledgement. Keep
// reservations with dates, questions about check-in and cancellations intact.
export function isPlainFrontDeskRequest(words: string) {
  if (isPlainBookingRequest(words)) return true;
  const phrase = words.normalize("NFKC").replace(/[\s\p{P}]/gu, "");
  return /^(?:(?:您好|你好|請問|请问)?(?:我(?:們|们)?(?:想要?|要|需要)|(?:請|请)?[幫帮]我)(?:[辦办]理)?入住){1,2}$/u.test(phrase);
}

function arrivalText(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "");
}

export function isNuboArrivalCancellation(value: string) {
  const text = arrivalText(value);
  return CANCELLATION_PATTERNS.some((pattern) => pattern.test(text));
}

export function classifyNuboArrivalIntent(value: string): NuboArrivalIntent | null {
  const text = arrivalText(value).replace(/\s+/gu, " ");
  if (!text || isNuboArrivalCancellation(text)) return null;
  if (CHECK_IN_PATTERNS.some((pattern) => pattern.test(text))) return "checkin";
  if (isPlainBookingRequest(text) || BOOKING_PATTERNS.some((pattern) => pattern.test(text))) return "booking";
  if (LODGING_PATTERNS.some((pattern) => pattern.test(text))) return "lodging";
  return null;
}

// A noisy first utterance sometimes transcribes 訂房 as 病房. Only flag
// uncertainty after the spoken hotel reply has actually asked for stay details.
export function needsBookingSpeechReview(guest: string, reply: string) {
  const utterance = guest.replace(/[\s\p{P}]/gu, "");
  const question = reply.replace(/\s/gu, "");
  const asksCheckInDate = /(?:哪一?天|[什甚]麼時候|哪個日期).{0,8}入住|入住.{0,5}日期/u.test(question);
  const asksNightsAndGuests = /住[幾几]晚/u.test(question) && /[幾几](?:位|人)|多少人/u.test(question);
  return /^(?:我想要?|我要)病房$/u.test(utterance) && (asksCheckInDate || asksNightsAndGuests) &&
    !/醫|医|醫院|医院|病房|就診|就医/u.test(question);
}

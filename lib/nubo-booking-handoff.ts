import { isRoomPhotoFloor, type RoomPhotoFloor } from "./nubo-room-photos.ts";
import { JINXIN_ROOM_RATES } from "./nubo-jinxin-reference.ts";
import { floorsForRequiredAmenities, hasPmsFloorScope } from "./pms-facility-floors.ts";

export const GUEST_KIOSK_URL = "https://nubosci.ainubohub.com/#/standby";
export const GUEST_BOOKING_URL = "https://ainubohotels.com/";
type Purpose = "stay" | "rest" | "existing";
type Fields = Record<string, unknown>;
type Offer = { roomCode: string; roomName: string; referenceTwd: number | null; photoFloor?: RoomPhotoFloor };
const DAY = 86_400_000;

export function inventoryPurpose(toolName?: string) {
  if (toolName === "pms_check_availability") return "stay";
  if (toolName === "pms_check_rest_availability") return "rest";
  return null;
}

export function stayReference(code: string, name: string, checkIn: unknown, checkOut: unknown) {
  const rate = JINXIN_ROOM_RATES.find(room => room.code === code && room.name === name);
  if (!rate || typeof checkIn !== "string" || typeof checkOut !== "string") return null;
  const start = Date.parse(checkIn), end = Date.parse(checkOut);
  const nights = (end - start) / DAY;
  if (!Number.isInteger(nights) || nights < 1 || nights > 31) return null;
  let total = 0;
  for (let night = start; night < end; night += DAY) {
    const weekday = new Date(night).getUTCDay();
    total += [rate.sunday, rate.weekday, rate.weekday, rate.weekday, rate.weekday, rate.friday, rate.saturday][weekday];
  }
  return total;
}

export function availableBookingOffers(purpose: "stay" | "rest", args: Fields, result: Fields): Offer[] {
  const age = Date.now() - Date.parse(String(result.asOf));
  if (!Number.isFinite(age) || age < -60_000 || age > 300_000 || result.contactCardShown === true) return [];
  const floors = floorsForRequiredAmenities(args.requiredAmenities);
  if (!floors || (floors.length ? !hasPmsFloorScope(result, floors) : result.inventoryView !== "guest-room-types-v1") ||
      !Array.isArray(result.roomTypes) || result.ok === false) return [];
  if (purpose === "stay" && (result.covered !== true || result.source !== "live")) return [];
  if (purpose === "rest" && (typeof result.startAt !== "string" || result.durationMinutes !== Number(args.durationMinutes))) return [];
  return result.roomTypes.flatMap(room => {
    if (!room || typeof room.name !== "string" || typeof room.code !== "string" ||
        !Number.isInteger(room.availableCount) || room.availableCount < 1) return [];
    const referenceTwd = purpose === "stay" ? stayReference(room.code, room.name, args.checkIn, args.checkOut)
      : result.durationMinutes === 180 ? 890 : null;
    return [{ roomCode: room.code, roomName: room.name, referenceTwd, ...(isRoomPhotoFloor(room.photoFloor) ? { photoFloor: room.photoFloor } : {}) }];
  });
}

export const BOOKING_HANDOFF_TOOL = {
  name: "guide_guest_booking",
  description: "旅客明確要求開訂房網頁選 open_booking，開自助入住頁選 open_page，直接開頁並回傳狀態。已在 OTA 或本館訂妥選 existing；新訂或休息須選本輪 PMS 回傳的可售房型。工具不建立訂單或扣款。",
  parameters: {
    type: "OBJECT",
    properties: {
      purpose: { type: "STRING", enum: ["stay", "rest", "existing", "open_page", "open_booking"] },
      roomCode: { type: "STRING", description: "新訂或休息時本次已核對可售、符合需求的房型碼。已預訂免填。" },
    },
    required: ["purpose"],
  },
};

function bookingFlow(live: boolean) {
  return `錦新館接待分流：
明確要求開訂房網頁或官網就呼叫 guide_guest_booking(purpose=open_booking)，自助入住頁或 nubosci.ainubohub.com 則用 open_page。不查房、不追問、不假設已有訂單。pageStatus=opened 只說當前一步（官網請點「住宿洽詢」，自助機待機頁請輕觸螢幕開始），blocked 請點 NUBO 畫面的訂房／入住連結。問怎麼開、已在操作或拒絕開頁時只回答問題。
已向飯店或 OTA 訂妥，呼叫 guide_guest_booking(purpose=existing)，引導用本館入住 QR 或確認信編號。第三方編號查不到請飯店核對，勿重訂。預付勿重付，只付原訂單已核對的尾款。
新訂住宿或休息，條件齊就查 PMS。只選本次 bookingOffers 中符合日期、人數、設備的一種房。referenceTwd 是每房全程或休息時段參考總價，空值說房價待確認。handoff=after_spoken_quote ${live ? "依本次查詢報住宿日期、晚數、人數或休息時段，再報" : "只報"}房型、參考總價、下一步，說完自動開頁，免追問或另開。已在頁面、只問資訊或拒絕開頁傳 navigation=information_only。以上情況、無合適房或團體待報價均不自動開頁。勿用 open_website 代替。
cross_midnight_rest_needs_confirmation 只報已知方案價和「跨日房況請洽櫃檯。」不可說客滿、停賣或改用隔天房況。
自助頁住宿按「現場訂房」、短休按「休息」，顯示洽櫃檯則按「客服協助」。官網先點「住宿洽詢」，再依旅客描述的日期、房型、金額、付款方式一次帶一步。付款由本人確認，不口述卡號或驗證碼。未顯示成功不得稱已付款或訂妥。未跳頁請點 NUBO 訂房／入住連結。勿宣稱看見其他分頁。`;
}
export const BOOKING_FLOW = bookingFlow(false);
export const LIVE_BOOKING_FLOW = bookingFlow(true);

// Speech-to-text may write prices in local digits, words or Chinese numerals.
function quotedOffer(text: string, offers: Offer[]) {
  const line = text.normalize("NFKC").toLowerCase().replace(/[ ,，.]/g, "");
  if (!line || /換個日期|要不要改|要改成|願意改|換成.+嗎|wouldyou(?:prefer|consider)an?alternative/i.test(line)) return false;
  const currency = /元|圓|圜|円|塊|块|台幣|臺幣|twd|nt\$|dollars?|đài tệ|đôla|대만달러|대만달라|台湾ドル|バーツ|ดอลลาร์|달러/u;
  const digits = line.replace(/[零〇一二兩三四五六七八九十百千萬]+/gu, word => {
    let total = 0, group = 0, value = 0;
    const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 萬: 10000 };
    for (const ch of word.replaceAll("兩","二").replaceAll("〇","零")) {
      if (ch === "萬") { total += (group + value || 1) * 10000; group = value = 0; }
      else if (units[ch]) { group += (value || 1) * units[ch]; value = 0; }
      else value = value * 10 + "零一二三四五六七八九".indexOf(ch);
    }
    return String(total + group + value);
  });
  const amounts = new Set(digits.match(/\d+/gu) ?? []);
  return offers.some(offer => offer.referenceTwd !== null && amounts.has(String(offer.referenceTwd))) ||
    (currency.test(line) && offers.some(offer => line.includes(offer.roomName))) ||
    (offers.some(offer => offer.referenceTwd === null && line.includes(offer.roomName)) && /確認|核對/u.test(line)) ||
    (!/[\p{Script=Han}]/u.test(line) && currency.test(text.toLowerCase()) && offers.some(offer => offer.referenceTwd !== null));
}

function informationOnly(text: string) {
  return /(?:不要|不想|不用|別|不必).{0,7}(?:跳|開|訂房頁)|只(?:是)?(?:想|要)?(?:問價|詢價|看價|比價)|(?:已經|正在|目前|我在).{0,8}(?:自助頁|訂房頁|訂房網頁)|(?:只|就)看(?:看)?價|price.only|just (?:checking|comparing) prices|do(?:n.t| not) open|already on (?:the|this) (?:page|site)|料金だけ|開かないで|すでに.{0,6}画面|가격만|열지 마|chỉ (?:hỏi|xem) giá|đừng mở/iu.test(text);
}

// Match completed, unambiguous speech commands. Other phrasings use the same voice tool.
const directPageCommands = [
  /^(?:(?:麻煩|請|可以|我要|我想|幫我|替我|直接|自動|現在)\s*)*(?:開啟|打開|開|前往)\s*(?:https?:\/\/)?nubosci\.ainubohub\.com(?:\/#\/standby|\/)?\s*(?:的)?(?:網頁|網站|分頁|頁面)?(?:嗎)?$/iu,
  /^(?:麻煩|請問|請|可以|可不可以|能不能|能否|我要|我想要?)?(?:請)?(?:你|妳)?(?:現在|直接|自動|先)?(?:幫我|替我|帶我)?(?:直接|自動)?(?:開啟|打開|開|進入|前往)(?:一下|那個|這個)?(?:飯店的?|酒店的?|旅客)?(?:自助(?:訂房|入住|服務|辦理)?|訂房|入住)(?:的)?(?:網頁|網站|頁面|分頁|頁)(?:好嗎|可以嗎|嗎|謝謝)?$/u,
  /^(?:please\s+|(?:can|could) you\s+(?:please\s+)?)?(?:open|show me|take me to) (?:the |your )?(?:self[- ]service|booking|check[- ]in) (?:page|site|website|tab)(?: for me| please)?$/iu,
  /^(?:予約|チェックイン|セルフサービス)(?:の)?(?:ページ|サイト|画面)(?:を)?開(?:いて(?:ください|ほしいです)?|けてください)$/u,
  /^(?:예약|체크인|셀프서비스)\s*(?:페이지|화면)(?:를|을)?\s*열어\s*(?:주세요|줘요|줘)$/u,
  /^(?:vui lòng |hãy |giúp tôi )?mở (?:giúp tôi )?trang (?:đặt phòng|tự phục vụ|nhận phòng)(?: giúp tôi)?$/iu,
];

// An explicit booking request and an already-booked guest have different destinations.
function wantsBookingPage(words: string) {
  return /訂房|订房|官網|官网|ainubohotels\.com|\bbooking\b|予約|예약|đặt phòng/iu.test(words) &&
    !/nubosci\.ainubohub\.com|自助入住|入住頁|check[- ]?in|チェックイン|체크인|nhận phòng/iu.test(words);
}

function offerUrl(purpose: Purpose, configured: string | null) {
  return purpose === "stay" ? configured || GUEST_BOOKING_URL : GUEST_KIOSK_URL;
}

function describesExistingReservation(words: string) {
  const text = words.normalize("NFKC").toLowerCase();
  if (/如果|假如|假設|還沒|尚未|沒有(?:在.{0,16})?(?:訂|預)|取消|まだ予約|予約していません|예약하지|chưa đặt|cancelled|canceled|haven.t booked|if i (?:have|had|book)/iu.test(text)) return false;
  return /(?:已經?|早就|之前|事先).{0,20}(?:[訂订]好|預[訂定約]|[訂订]了|[訂订]過|有[訂预]單)|(?:我有|我有一[筆張個]).{0,10}(?:訂單|預訂|入住碼)|(?:agoda|booking\.?com|expedia|ota).{0,12}(?:[訂订]好|[訂订]了|已付|付清)|(?:i|we) (?:already (?:have|booked|paid)|(?:have|'ve) (?:a reservation|booked|paid))|(?:予約済み|予約しました|予約しています)|예약(?:했|되어)|(?:tôi|mình) đã (?:đặt|thanh toán)/iu.test(text);
}

const existingBookingStep = /qr|入住碼|訂單編號|預訂編號|booking (?:number|reference)|reservation (?:number|code)|予約番号|예약 번호|mã (?:đặt phòng|nhận phòng)/iu;

// One controller per guest call. A superseded lookup or interrupted reply must never navigate later.
export class GuestBookingHandoff {
  private revision = 0;
  private latest: { purpose: Purpose; offers: Offer[]; asOf: number } | null = null;
  private pending: { url: string; spoken: boolean; ended: boolean; offers: Offer[]; stepSpoken: boolean; existing: boolean } | null = null;
  private photoNarration = "";
  private mentionedRooms: Offer[] = [];
  private reservationPhoto: { floor: RoomPhotoFloor; received: number } | null = null;
  private guestWords = "";
  private replyWords = "";
  private suppressPage = false;
  private directPage: { url: string; status: "opened" | "blocked" } | null = null;
  private playing = false;
  private attempted = new Set<string>();

  private readonly open: (url: string) => boolean;
  private readonly show: (url: string, blocked: boolean) => void;

  constructor(open: (url: string) => boolean, show: (url: string, blocked: boolean) => void) {
    this.open = open;
    this.show = show;
  }

  reset() {
    this.invalidate();
    this.attempted.clear();
    this.guestWords = "";
    this.suppressPage = false;
    this.directPage = null;
    this.playing = false;
  }

  invalidate() {
    this.latest = null;
    this.photoNarration = "";
    this.mentionedRooms = [];
    this.reservationPhoto = null;
    this.replyWords = "";
    this.pending = null;
    return ++this.revision;
  }

  interrupt() { this.pending = null; this.replyWords = ""; }

  guestTurn() {
    this.photoNarration = "";
    this.interrupt();
    ++this.revision;
    this.guestWords = "";
    this.suppressPage = false;
    this.directPage = null;
  }

  guestTranscript(words: string) {
    this.guestWords = words.startsWith(this.guestWords) ? words : this.guestWords + words;
    if (informationOnly(this.guestWords)) { this.suppressPage = true; this.interrupt(); }
  }

  finishGuestSpeech() {
    if (this.directPage || this.suppressPage) return;
    const words = this.guestWords.normalize("NFKC").trim().replace(/[，。,.!?！？]+$/u, "").trim();
    const compact = words.replace(/(?<=[\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, "");
    if (directPageCommands.some(command => command.test(compact))) this.openPage(wantsBookingPage(compact));
  }

  private openPage(booking: boolean) {
    if (this.suppressPage) return { ok: false, reason: "guest_requested_information_only" };
    if (!this.directPage) {
      this.interrupt();
      ++this.revision;
      const url = booking ? GUEST_BOOKING_URL : GUEST_KIOSK_URL;
      this.directPage = { url, status: this.launch(url) ? "opened" : "blocked" };
    }
    const { url, status } = this.directPage;
    const nextStep = status === "blocked"
      ? "Ask the guest to tap the booking/check-in link on the NUBO call screen."
      : url === GUEST_BOOKING_URL
      ? "In the guest’s language, guide them to 住宿洽詢 (Stay inquiry) on the hotel website. Do not give kiosk instructions."
      : "Give one concrete action now in the guest's language: on the welcome screen, tap 輕觸螢幕開始 (Touch the screen to start). If the guest already described a later screen, give only the next button on that screen.";
    return { ok: true, destination: this.destination(url), pageStatus: status, pageLinkAvailable: true, nextStep };
  }

  replyTranscript(words: string) {
    if (this.latest?.offers.length) {
      this.photoNarration = (this.photoNarration + words).slice(-1200);
      const name = this.photoNarration.replace(/\s+/gu, "");
      const codes: string[] = this.photoNarration.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
      const mentioned = this.latest.offers.filter(room => name.includes(room.roomName) || codes.includes(room.roomCode));
      if (mentioned.length) this.mentionedRooms = mentioned;
    }
    if (!this.pending && !this.suppressPage && !this.attempted.has(GUEST_KIOSK_URL) && describesExistingReservation(this.guestWords)) {
      this.arm(GUEST_KIOSK_URL, [], true);
    }
    if (!this.pending) return;
    this.replyWords += words;
    this.pending.stepSpoken = this.pending.existing ? existingBookingStep.test(this.replyWords)
      : quotedOffer(this.replyWords, this.pending.offers);
  }

  rememberReservation(revision: number, result: Fields) {
    if (revision !== this.revision || result.matched !== true || !result.reservation || typeof result.reservation !== "object") return;
    const row = result.reservation as Fields;
    if (row.status === "confirmed" && (row.stayStatus === "checked_in" || row.stayStatus === "not_checked_in") && isRoomPhotoFloor(row.photoFloor)) {
      this.reservationPhoto = { floor: row.photoFloor, received: Date.now() };
    }
  }

  roomPhotoFloor(roomCode?: unknown): RoomPhotoFloor | null {
    if (!this.latest) return this.reservationPhoto && !roomCode && Date.now() - this.reservationPhoto.received <= 300_000
      ? this.reservationPhoto.floor : null;
    if (Date.now() - this.latest.asOf > 300_000) return null;
    const guestRoom = this.latest.offers.filter(room => this.guestWords.replace(/\s+/gu, "").includes(room.roomName));
    const rooms = roomCode != null
      ? this.latest.offers.filter(room => room.roomCode === roomCode)
      : guestRoom.length ? guestRoom : this.mentionedRooms.length ? this.mentionedRooms : this.latest.offers;
    const floor = rooms[0]?.photoFloor;
    return floor && rooms.every(room => room.photoFloor === floor) ? floor : null;
  }

  inventory(revision: number, purpose: "stay" | "rest", args: Fields, result: Fields, stayBookingUrl: string | null = null) {
    if (revision !== this.revision) return { ok: false, reason: "lookup_superseded", bookingOffers: [] };
    const offers = availableBookingOffers(purpose, args, result);
    this.latest = { purpose, offers, asOf: Date.parse(String(result.asOf)) };
    if (args.navigation === "information_only") this.suppressPage = true;
    if (!offers.length || this.suppressPage) return { ...result, bookingOffers: offers, handoff: "none" };
    const url = offerUrl(purpose, stayBookingUrl);
    this.arm(url, offers);
    return { ...result, bookingOffers: offers, handoff: this.pending ? "after_spoken_quote" : "link_already_offered",
      destination: this.destination(url),
      nextAction: "Speak one suitable available room and its reference price now. Automatic navigation is scheduled after your spoken offer. Give one next step for the destination. Do not ask whether to open or call another tool to open it." };
  }

  request(args: Fields, stayBookingUrl: string | null) {
    const purpose = args.purpose;
    if (purpose === "open_page" || purpose === "open_booking") {
      return this.openPage(purpose === "open_booking" || wantsBookingPage(this.guestWords));
    }
    if (purpose !== "existing" && purpose !== "stay" && purpose !== "rest") return { ok: false };
    if (purpose !== "existing") {
      const latest = this.latest;
      const age = latest ? Date.now() - latest.asOf : NaN;
      if (!latest || !Number.isFinite(age) || age > 300_000 || age < -60_000 || latest.purpose !== purpose ||
          !latest.offers.some(room => room.roomCode === args.roomCode)) return { ok: false, reason: "matching_live_offer_required" };
      this.mentionedRooms = latest.offers.filter(room => room.roomCode === args.roomCode);
    } else {
      // An existing booking keeps its verified floor when the kiosk page opens.
      const reservationPhoto = this.reservationPhoto;
      this.invalidate();
      this.reservationPhoto = reservationPhoto;
    }
    const url = offerUrl(purpose, stayBookingUrl);
    if (this.suppressPage) return { ok: false, reason: "guest_requested_information_only" };
    if (!this.attempted.has(url)) {
      if (purpose === "existing") this.launch(url);
      else this.arm(url, this.latest!.offers.filter(offer => offer.roomCode === args.roomCode));
    }
    return { ok: true, destination: this.destination(url), pageLinkAvailable: true };
  }

  private destination(url: string) {
    const destination = new URL(url);
    return destination.origin === new URL(GUEST_KIOSK_URL).origin && destination.pathname === "/"
      ? "self_service_kiosk" : "hotel_booking_page";
  }

  private arm(url: string, offers: Offer[], existing = false) {
    if (this.attempted.has(url) || this.pending?.url === url) return;
    this.show(url, false);
    this.replyWords = "";
    this.pending = { url, spoken: false, ended: false, offers, stepSpoken: false, existing };
  }

  spoken() { if (this.pending) this.pending.spoken = true; this.flush(); }
  endReply() {
    if (this.pending?.stepSpoken) this.pending.ended = true;
    this.flush();
  }
  playback(active: boolean) { this.playing = active; if (!active) this.flush(); }
  manual(url: string) { this.pending = null; this.attempted.add(url); }

  private flush() {
    if (this.pending?.ended && this.pending.spoken && this.pending.stepSpoken && !this.playing) this.launch(this.pending.url);
  }
  private launch(url: string) {
    this.pending = null;
    this.attempted.add(url);
    const opened = this.open(url);
    this.show(url, !opened);
    return opened;
  }
}

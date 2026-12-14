import { JINXIN_ROOM_RATES } from "./nubo-jinxin-reference.ts";
import { stayReference } from "./nubo-booking-handoff.ts";

type Fields = Record<string, unknown>;
const DAY = 86_400_000;
function dateMs(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : NaN;
}

// The guest can state either the departure date or the number of nights.
// Never silently assume one night or send a conflicting range to the PMS.
export function stayRequest(input: Fields) {
  const { checkIn, checkOut, nights, adults, roomCode, ...options } = input;
  const start = dateMs(checkIn);
  if (!Number.isFinite(start) || !Number.isInteger(adults) || Number(adults) < 1) return null;
  const count = nights ?? ((dateMs(checkOut) - start) / DAY);
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 365) return null;
  const end = new Date(start + count * DAY).toISOString().slice(0, 10);
  if (checkOut != null && end !== checkOut) return null;
  return { args: { ...options, checkIn: String(checkIn), checkOut: end, adults: Number(adults) },
    nights: count, roomCode: typeof roomCode === "string" ? roomCode.trim().toUpperCase() : "" };
}

type Stay = NonNullable<ReturnType<typeof stayRequest>>;

function reference(stay: Stay, code: string, name: string) {
  const { checkIn, checkOut } = stay.args;
  const total = stayReference(code, name, checkIn, checkOut);
  if (total == null) return null;
  const nightly = Array.from({ length: stay.nights }, (_, i) => {
    const day = dateMs(checkIn) + i * DAY;
    const date = new Date(day).toISOString().slice(0, 10);
    return { date, twd: stayReference(code, name, date, new Date(day + DAY).toISOString().slice(0, 10)) };
  });
  return { roomCode: code, roomName: name, totalTwd: total, nightly };
}

// Only the handoff controller can authorize a booking. Rate-card data never
// enters bookingOffers and cannot manufacture availability or trigger navigation.
export function stayAnswer(stay: Stay, handoff: Fields) {
  if (handoff.reason === "lookup_superseded" || stay.args.adults > 4) return handoff;
  const { checkIn, checkOut, adults } = stay.args;
  const dateLabel = (iso: string) => Number(iso.slice(5,7)) + "月" + Number(iso.slice(8)) + "日";
  const period = `${dateLabel(checkIn)}入住、${dateLabel(checkOut)}退房，${adults}位成人住${stay.nights}晚`;
  const summary = { checkIn, checkOut, nights: stay.nights, adults, currency: "TWD",
    priceSource: "hotel_reference_per_room", bookingConfirmed: false };
  const offers = Array.isArray(handoff.bookingOffers) ? handoff.bookingOffers : [];
  const age = Date.now() - Date.parse(String(handoff.asOf));
  const confirmed = age >= -60_000 && age <= 300_000 && handoff.covered === true && handoff.source === "live" && handoff.ok !== false &&
    Array.isArray(handoff.roomTypes) && handoff.roomTypes.length > 0;
  const { roomTypes, speechText, ...safe } = handoff;
  if (handoff.source === "live" && handoff.covered === true && handoff.sellableConfirmed === true &&
      handoff.immediateAccessConfirmed === false && age >= -60_000 && age <= 300_000 &&
      Array.isArray(handoff.sellableRoomTypes) && handoff.sellableRoomTypes.length) {
    const choice = stay.roomCode ? handoff.sellableRoomTypes.find(row => row.code === stay.roomCode)
      : handoff.sellableRoomTypes[0];
    const sale = choice ? `系統顯示${choice.name}開放訂房，能否立即入住還需櫃檯確認。`
      : "指定房型還需櫃檯確認。";
    return { ...safe, stay: summary, inventoryConfirmed: false, bookingOffers: [], handoff: "none",
      speechText: period + "。" + sale,
      speechGuide: "依本次可售資訊回答，不承諾立即入住，不說客滿，不開訂房頁。" };
  }
  if (confirmed && offers.length) {
    const choice = offers.find(o => o.roomCode === stay.roomCode) ?? offers.find(o => o.referenceTwd != null) ?? offers[0];
    const other = stay.roomCode && !offers.some(o => o.roomCode === stay.roomCode);
    const price = choice.referenceTwd == null ? "房價還需確認" : `每房全程參考價為新台幣${choice.referenceTwd}元`;
    return { ...safe, stay: summary, inventoryConfirmed: true,
      speechText: `${period}。${other ? "指定房型目前無法提供，另有" : "目前有"}${choice.roomName}，${price}。`,
      reference: reference(stay, choice.roomCode, choice.roomName),
      preferredRoomAvailable: stay.roomCode ? offers.some(o => o.roomCode === stay.roomCode) : undefined,
      speechGuide: "先報入住、退房、晚數、成人數，再說本次可售房型與每房全程參考總價。指定房型無房要先說明，再提替代。實付依訂房確認。" };
  }
  if (confirmed && Array.isArray(roomTypes) && roomTypes.every(r => r.availableCount === 0)) {
    return { ...safe, stay: summary, inventoryConfirmed: true, bookingOffers: [], handoff: "none",
      speechText: `${period}，目前沒有符合條件的房型。`,
      speechGuide: "說明日期、晚數與人數，這次沒有符合條件的房型，可詢問其他日期。" };
  }
  const floors = (stay.args as Fields).requiredAmenities;
  const code = stay.roomCode || (adults === 1 ? "PS" : adults === 2 ? "CD" : "NF");
  const rate = JINXIN_ROOM_RATES.find(r => r.code === code);
  const fits = adults <= (code === "PS" ? 1 : ["NF","NV"].includes(code) ? 4 : 2);
  const example = rate && fits && !(Array.isArray(floors) && floors.length) ?
    reference(stay, rate.code, rate.name) : null;
  if (handoff.code === "floor_inventory_unavailable") {
    return { ok: false, code: handoff.code, inventoryConfirmed: false, stay: summary,
      bookingOffers: [], handoff: "none", referenceOnly: null,
      speechText: "目前無法確認有指定設備的空房，請掃右上角 LINE QR Code 或致電 04-2223-1157。",
      speechGuide: "不報全館房況、不推房、不開頁、不說客滿。" };
  }
  if (handoff.code === "room_readiness_unverified") {
    return { ok: false, code: handoff.code, inventoryConfirmed: false, stay: summary,
      bookingOffers: [], handoff: "none", referenceOnly: example,
      speechText: `${period}。目前還無法確認房間是否已整理好，請洽櫃檯確認。`,
      speechGuide: "不推房、不開頁、不說客滿。旅客有問價格才可補充 referenceOnly 參考價。" };
  }
  return { ok: false, code: handoff.code || "availability_unconfirmed", inventoryConfirmed: false,
    stay: summary, bookingOffers: [], handoff: "none", referenceOnly: example,
    speechText: `${period}。${example ? `以${example.roomName}為例，每房全程參考價為新台幣${example.totalTwd}元。` : ""}實際房況還需館方確認。`,
    speechGuide: "先說入住、退房、晚數和人數。若有 referenceOnly，可舉例說明館方每房全程參考價。房況仍需館方確認，不保證有房或客滿，不開訂房頁。" };
}

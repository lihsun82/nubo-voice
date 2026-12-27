"use client";
import {deskSalesIntent} from "./desk-sales-intent.ts";
import { detectNuboGuestSpeechLanguage, getNuboGuestSpeechLanguage } from "@/lib/nubo-kiosk-language";
import {
  amenityProblem,
  cleanPhrase,
  isInformation,
  staffNeeds,
  supplyItems,
  withdrawn,
  type StaffNeed,
} from "./nubo-staff-intent.ts";

let call = "";
let deskSales=false;
let lastTurn:
  | {
      receipts: Map<StaffNeed["kind"], ReturnType<typeof notify>>;
      needs: StaffNeed[];
      blocked: boolean;
      partial: boolean;
      at: number;
    }
  | undefined;
function newId() {
  return window.crypto.randomUUID?.() ?? String(Date.now()) + "-" + Math.random().toString(36).slice(2);
}
export function startStaffSession(desk=false) {
  deskSales=desk;
  call = newId();
  lastTurn = undefined;
}
async function notify(need: StaffNeed, via: "voice" | "button", speech = "", inquiry?:ReturnType<typeof deskSalesIntent>) {
  if (!call) call = newId();
  const path = need.kind === "amenity" ? "guest-service" : "arrival-intent";
  const body = JSON.stringify({
    ...need,
    inquiry,
    callId: call,
    source: "staff_request_v1",
    via,
    guestLanguage: detectNuboGuestSpeechLanguage(speech) ?? getNuboGuestSpeechLanguage(),
  });
  try {
    const res = await fetch("/api/notify/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    });
    const receipt = await res.json();
    if (res.ok && receipt.ok && (receipt.sent || receipt.duplicate)) return receipt;
  } catch {
    /* Keep the conversation running even on a network error. */
  }
  console.warn("[staff-request] unconfirmed", need.kind);
  return { ok: false, sent: false, error: "無法確認通知結果，請直接聯絡櫃檯。" };
}
export function trackStaffTurn(speech: string, partial = true) {
  const text = cleanPhrase(speech);
  // Do not keep the transcript, name, contact or reservation number in this state.
  const needs = partial ? [] : staffNeeds(text);
  const inquiry=deskSales && !partial && !needs.some(n=>n.kind==="checkin") ? deskSalesIntent(text) : undefined;
  if(inquiry && !needs.some(n=>n.kind==="booking"))needs.push({kind:"booking"});
  const receipts = new Map<StaffNeed["kind"], ReturnType<typeof notify>>();
  lastTurn = {
    receipts,
    needs,
    blocked: withdrawn(text) || isInformation(text) || amenityProblem.test(text),
    partial,
    at: Date.now(),
  };
  for (const need of needs) receipts.set(need.kind, notify(need, "voice", text, need.kind==="booking"?inquiry:undefined));
}
export function staffButton(kind: "checkin" | "assistance") {
  void notify({ kind }, "button");
}

// The model can also recognise a request from audio. Reuse the guest's
// finalised items and the same server receipt. Keep escalations independent.
export function staffTool(name: string, args: Record<string, unknown>) {
  const arrival = name === "notify_arrival_intent";
  if (!arrival && name !== "guest_service_alert") return null;
  const text = cleanPhrase(String((arrival ? args.transcript : args.issue) ?? ""));
  if (
    !arrival &&
    (amenityProblem.test(text) ||
      /緊急|送醫|危險|火災|報警|協助聯絡|經理|主管|客訴|賠償|退款|維修|漏水|失竊|救護|urgent|manager|refund|repair/iu.test(
        text,
      ))
  )
    return null;
  const candidates = staffNeeds(text);
  if (!arrival && !supplyItems(text).length && !candidates.length) return null;
  const current = lastTurn && Date.now() - lastTurn.at < 12_000 ? lastTurn : undefined;
  if (current?.partial) return Promise.resolve({ ok: false, sent: false, notificationStatus: "pending" });
  if (current?.blocked || withdrawn(text) || isInformation(text))
    return Promise.resolve({ ok: false, sent: false, reason: "unconfirmed" });
  const expected = arrival
    ? args.intent === "checkin"
      ? "checkin"
      : "booking"
    : (candidates[0]?.kind ?? "amenity");
  const known = current?.needs.find((n) => n.kind === expected);
  const receipt = known && current?.receipts.get(known.kind);
  if (receipt) return receipt;
  let need = known ?? candidates.find((n) => n.kind === expected);
  if (arrival && current?.needs.some((n) => n.kind === "booking" || n.kind === "checkin") && !known)
    need = undefined;
  if (!need && !arrival && expected === "amenity" && supplyItems(text).length) {
    need = { kind: "amenity", items: supplyItems(text) };
  }
  if (!need) return Promise.resolve({ ok: false, sent: false, reason: "unconfirmed" });
  const room = String(args.roomNumber ?? "").trim();
  if (need.kind === "amenity" && !need.room && /^[1-9]\d{2,3}$/.test(room)) need = { ...need, room };
  return notify(need, "voice", text);
}

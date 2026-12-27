import {sendDeskSales} from "./nubo-desk-sales-delivery";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession, getGuestDeviceSession, isSameOriginRequest } from "@/lib/nubo-admin-auth";
import { usageSource } from "@/lib/nubo-usage-identity";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { pushHotelLineText } from "@/lib/nubo-hotel-line";
import { formatNuboGuestLanguage } from "@/lib/nubo-guest-language";
import { labels, supplies, type StaffNeed } from "@/lib/nubo-staff-intent";

const requestSchema = z.object({
  kind: z.enum(["booking", "checkin", "amenity", "assistance"]),
  inquiry: z.enum(["price","availability","booking"]).optional(),
  callId: z.string().regex(/^[\w-]{8,80}$/),
  via: z.enum(["voice", "button", "audio"]),
  guestLanguage: z.string().max(32).nullable().optional(),
  room: z
    .string()
    .regex(/^[1-9]\d{2,3}$/)
    .optional(),
  items: z
    .array(
      z.object({
        name: z.string().refine((n) => supplies.some((s) => s[0] === n)),
        amount: z.number().int().min(1).max(99).optional(),
      }),
    )
    .min(1)
    .max(supplies.length)
    .optional(),
});
type Kind = StaffNeed["kind"];
type Outcome = { channel?:string; state: "pending" | "accepted" | "failed" | "limited" | "partial"; at: string };
type Entry = { at: number; result: Promise<boolean> };
type Bucket = { start: number; count: number };
type State = {
  requests: Map<string, Entry>;
  rate: Map<string, Bucket>;
  latest: Partial<Record<Kind, Outcome>>;
};
// Both API routes and the secondary audio handler share the same in-process ledger.
const root = globalThis as typeof globalThis & { nuboStaffV1?: State };
const state: State = (root.nuboStaffV1 ??= { requests: new Map(), rate: new Map(), latest: {} });
export function recentStaffResults() {
  return (Object.keys(labels) as Kind[]).map((kind) => ({
    kind,
    label: labels[kind],
    ...state.latest[kind],
  }));
}
function response(status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json(
    { ok: status === 200, sent: false, ...extra },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}
function record(kind: Kind, status: Outcome["state"], channel="line") {
  return (state.latest[kind] = { channel, state: status, at: new Date().toISOString() });
}
function spend(source: string, now: number) {
  for (const [k, b] of state.rate) if (now - b.start >= 60_000) state.rate.delete(k);
  const bucket = state.rate.get(source) ?? { start: now, count: 0 };
  state.rate.set(source, bucket);
  return ++bucket.count <= 12;
}
async function deliver(kind: Kind, text: string, sales?:Parameters<typeof sendDeskSales>[0]) {
  const channel=sales?"telegram":"line";
  const progress = record(kind, "pending",channel);
  let outcome: Outcome["state"];
  try {
    const result = sales ? await sendDeskSales(sales) : await pushHotelLineText(text);
    outcome = result.succeeded > 0 ? (result.failed ? "partial" : "accepted") : "failed";
    console.info("[staff-request]", kind, outcome, result.via);
  } catch {
    outcome = "failed";
    console.warn("[staff-request]", kind, "delivery failed");
  }
  if (state.latest[kind] === progress) record(kind, outcome,channel);
  return outcome === "accepted" || outcome === "partial";
}
export async function sendStaffRequest(req: NextRequest, body: unknown, route: "arrival" | "amenity") {
  // The internal audio path also calls here without a second pass through proxy.ts.
  if (
    /^(?:true|1|yes|on)$/i.test(process.env.NUBO_HOTEL_SANDBOX_MODE?.trim() ?? "") ||
    (process.env.RAILWAY_SERVICE_NAME === "nubo-jinxin-voice-test" &&
      process.env.RAILWAY_ENVIRONMENT_NAME === "testing")
  )
    return response(200, { skipped: true, reason: "test_environment" });
  if (!isSameOriginRequest(req)) return response(403);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return response(400);
  const { kind, items, room, guestLanguage, callId, via } = parsed.data;
  if (
    (kind === "amenity") !== !!items ||
    (kind === "amenity") !== (route === "amenity") ||
    (kind === "assistance" && via !== "button") ||
    (via === "button" && kind === "amenity")
  )
    return response(400);
  const device = await getGuestDeviceSession(req);
  if (!device && !(await getAdminSession(req))) return response(401);
  if (device?.room && !(await readRoomProfile(device.room))?.enabled) return response(403);
  const source = usageSource(req, device);
  const location =
    source.role === "room" ? source.roomNumber + " 房" : source.role === "desk" ? "櫃檯" : "管理員測試";
  const now = Date.now();
  for (const [key, entry] of state.requests) if (now - entry.at > 180_000) state.requests.delete(key);
  const id = JSON.stringify([source.id, source.roomNumber]);
  const keys: string[] = [];
  const pending = new Set<Entry>();
  function reserve(key: string, ttl: number) {
    const existing = state.requests.get(key);
    if (existing && now - existing.at < ttl) {
      pending.add(existing);
      return false;
    }
    keys.push(key);
    return true;
  }
  // A button and a voice turn can be part of the same encounter. Independent
  // guest sessions at a shared desk must still be able to request assistance.
  const fresh: NonNullable<StaffNeed["items"]> = [];
  if (items) {
    const names = new Set<string>();
    for (const item of items) {
      if (names.has(item.name)) continue;
      names.add(item.name);
      const scope = source.roomNumber || (via === "audio" && room ? room : callId);
      const callKey = JSON.stringify([id, scope, item.name]);
      const roomKey =
        !source.roomNumber && room && via !== "audio" ? JSON.stringify([id, room, item.name]) : null;
      const byRoom = roomKey && state.requests.get(roomKey);
      if (byRoom && now - byRoom.at < 120_000) {
        pending.add(byRoom);
        continue;
      }
      if (reserve(callKey, 120_000)) {
        fresh.push(item);
        if (roomKey) keys.push(roomKey);
      }
    }
  } else {
    const encounter = id + ":" + callId + ":" + kind;
    const button = id + ":button:" + kind;
    const cross = kind === "assistance" ? ["booking", "checkin"] : [kind, "assistance"];
    const related = cross
      .flatMap((k) => [
        state.requests.get(id + ":button:" + k),
        via === "button" ? state.requests.get(id + ":speech:" + k) : undefined,
      ])
      .find((e) => e && now - e.at < 20_000);
    if (related) pending.add(related);
    else if (
      reserve(via === "button" ? button : encounter, via === "button" ? 20_000 : 90_000) &&
      via !== "button"
    )
      keys.push(id + ":speech:" + kind);
  }
  const sales=(source.role==="desk" || (source.role==="admin" && parsed.data.inquiry)) && kind==="booking" ? (parsed.data.inquiry ?? "booking") : undefined;
  if (keys.length) {
    if (!spend(id, now)) {
      record(kind, "limited");
      return response(429);
    }
    const clock = new Date(now).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
    const topic=source.role!=="room" && kind==="booking" && parsed.data.inquiry;
    const title=topic ? ({price:"房價詢問",availability:"房況／房型詢問",booking:"訂房需求"})[topic] : labels[kind];
    const text = [
      "🛎️ NUBO｜" + title,
      "來源：" + location + " · " + (via === "button" ? "按鍵" : "語音"),
      "時間：" + clock + "（台灣時間）",
      via !== "button" ? "旅客語言：" + formatNuboGuestLanguage(guestLanguage) : "",
      fresh.length
        ? "品項：" + fresh.map((i) => i.name + (i.amount ? " × " + i.amount : "（數量待確認）")).join("、")
        : "",
      fresh.length && !source.roomNumber && room ? "口述房號：" + room + "（待核對）" : "",
      kind === "amenity"
        ? "請核對房號、數量、庫存與費用後再提供。"
        : kind === "booking"
          ? "請協助確認日期、人數及房況，尚未成立訂單。"
          : kind === "checkin"
            ? "請協助核對訂單及辦理入住。"
            : "請協助確認旅客想訂房或辦理入住。",
    ]
      .filter(Boolean)
      .join("\n");
    const entry = { at: now, result: deliver(kind, text, sales) };
    for (const key of keys) state.requests.set(key, entry);
    pending.add(entry);
    void entry.result.then((ok) => {
      if (!ok) for (const key of keys) if (state.requests.get(key) === entry) state.requests.delete(key);
    });
  }
  const ok = (await Promise.all([...pending].map((e) => e.result))).every(Boolean);
  return ok
    ? response(200, { sent: !!keys.length, duplicate: !keys.length, channel: sales?"telegram":"line", kind })
    : response(502, { error: "群組通知未確認，請聯絡櫃檯。" });
}

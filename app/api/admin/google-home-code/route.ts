import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { enableRelay, relayPost, remoteView } from "@/lib/home-relay-server";
import { z } from "zod";
import { getAdminSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";

export const runtime = "nodejs";
const lifetime = 5 * 60_000;
const name = z.string().max(120);
const room = z.object({ structure: name, room: name, selectable: z.boolean() }).strict();
const snapshot = z.object({
  current: name,
  rooms: z.array(room).max(256),
  devices: z.array(z.object({
    structure: name, room: name, device: name, controllable: z.boolean(),
  }).strict()).max(512),
}).strict();

// One owner-initiated setup at a time. No Google credentials, device IDs,
// control commands, persistent inventory or administrative cookies on X1.
type Setup = {
  id: string; owner: string; expires: number; attempts: number;
  enabledRelay?: boolean; code?: Buffer; device?: Buffer; requested: string | null;
  scan?: z.infer<typeof snapshot>; lastSeen?: number; serial: number;
};
let session: Setup | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const digest = (text: string) => createHash("sha256").update(text).digest();
const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

function current() {
  if (session && session.expires <= Date.now()) session = undefined;
  return session;
}

function renew(value: Setup) {
  value.expires = Date.now() + lifetime;
  clearTimeout(timer);
  timer = setTimeout(() => { if (session === value) session = undefined; }, lifetime);
  timer.unref();
}

function view(value?: Setup) {
  if (!value) return { phase: "idle" };
  return {
    id: value.id, phase: value.code ? "waiting" : value.scan ? "scanned" : "linked",
    remaining: Math.ceil((value.expires - Date.now()) / 1000),
    requested: value.requested, scan: value.scan,
    online: !!value.lastSeen && Date.now() - value.lastSeen < 12_000,
  };
}

export async function GET(request: NextRequest) {
  const admin = await getAdminSession(request);
  if (!admin) return reply({ error: "請先登入管理後台。" }, 401);
  const value = current();
  return reply({ ...view(value?.owner === admin.sub ? value : undefined), remote: remoteView(admin.sub) });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return reply({ error: "來源無效" }, 403);
  if (Number(request.headers.get("content-length")) > 512_000) return reply({ error: "裝置清單過大。" }, 413);
  const body = await request.json().catch(() => null);
  if (["remote", "revoke", "listen", "report", "claim"].includes(body?.action)) return relayPost(request, body);
  if (body?.action === "issue" || body?.action === "select" || body?.action === "end") {
    const admin = await getAdminSession(request);
    if (!admin) return reply({ error: "請先登入管理後台。" }, 401);
    const requested = name.trim().safeParse(body.room ?? "");
    if (!requested.success) return reply({ error: "請確認房間名稱。" }, 400);
    if (body.action === "issue") {
      const code = String(randomInt(10_000_000, 100_000_000));
      session = {
        id: randomBytes(16).toString("hex"), owner: admin.sub, expires: 0, attempts: 5,
        code: digest(code), requested: requested.data || null, serial: 0,
      };
      renew(session);
      return reply({ ...view(session), code, validSeconds: lifetime / 1000 });
    }
    const value = current();
    if (!value || value.owner !== admin.sub || body.id !== value.id) {
      return reply({ error: "配對已結束或已換裝置，請更新狀態。" }, 409);
    }
    if (body.action === "end") {
      session = undefined;
      clearTimeout(timer);
      return reply(view());
    }
    if (typeof body.room !== "string") return reply({ error: "請選擇房間。" }, 400);
    if (value.scan && requested.data) {
      const choices = value.scan.rooms.filter(r => r.room === requested.data);
      if (choices.length !== 1 || !choices[0].selectable) return reply({ error: "房名重複或不存在，請重新選擇。" }, 400);
    }
    value.requested = requested.data;
    return reply(view(value));
  }

  const value = current();
  if (body?.action === "redeem") {
    if (typeof body.code !== "string" || !/^\d{8}$/.test(body.code)) {
      return reply({ error: "請輸入 8 位數的 X1 設定碼。" }, 400);
    }
    if (!value?.code || value.attempts <= 0 || !timingSafeEqual(value.code, digest(body.code))) {
      if (value?.code && --value.attempts <= 0) session = undefined;
      return reply({ error: "設定碼錯誤、過期或已使用，請回後台重新取得。" }, 401);
    }
    const token = randomBytes(32).toString("hex");
    value.code = undefined;
    value.device = digest(token);
    value.lastSeen = Date.now();
    renew(value);
    return reply({ unlocked: true, token });
  }
  if (!value?.device || typeof body?.token !== "string" || body.token.length !== 64 ||
      !timingSafeEqual(value.device, digest(body.token))) {
    return reply({ error: "配對已結束，請重新取得設定碼。" }, 401);
  }
  if (body.action === "enableRelay") {
    if (!value.scan?.devices.length) return reply({ error: "請先掃描到裝置，再啟用網頁控制。" }, 409);
    if (value.enabledRelay) return reply({ error: "請重新配對後再啟用。" }, 409);
    const response = enableRelay(value.owner);
    if (response.ok) value.enabledRelay = true;
    return response;
  }
  if (body.action === "sync") {
    const parsed = snapshot.nullable().safeParse(body.scan);
    if (!parsed.success || !Number.isSafeInteger(body.serial) || body.serial < 1) {
      return reply({ error: "房間或裝置清單格式不符。" }, 400);
    }
    if (body.serial > value.serial) {
      value.scan = parsed.data ?? undefined;
      value.serial = body.serial;
    }
  } else if (body.action !== "poll") return reply({ error: "不支援的設定操作。" }, 400);
  value.lastSeen = Date.now();
  return reply({ requested: value.requested });
}

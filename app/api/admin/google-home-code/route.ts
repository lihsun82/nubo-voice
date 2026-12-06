import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";

export const runtime = "nodejs";
const lifetime = 5 * 60_000;
// One short-lived code for this kiosk service. No guest pairing or admin
// cookie is issued. A process restart invalidates outstanding setup codes.
let pending: { digest: Buffer; expires: number; attempts: number } | undefined;
const digest = (code: string) => createHash("sha256").update(code).digest();
const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return reply({ error: "來源無效" }, 403);
  const body = await request.json().catch(() => null);
  if (body?.action === "issue") {
    if (!await getAdminSession(request)) return reply({ error: "請先登入管理後台。" }, 401);
    const code = String(randomInt(10_000_000, 100_000_000));
    pending = { digest: digest(code), expires: Date.now() + lifetime, attempts: 5 };
    return reply({ code, validSeconds: lifetime / 1000 });
  }
  if (body?.action !== "redeem" || typeof body.code !== "string" || !/^\d{8}$/.test(body.code)) {
    return reply({ error: "請輸入 8 位數的 X1 設定碼。" }, 400);
  }
  // Check and consume without an intervening await, including for concurrent requests.
  if (!pending || pending.expires <= Date.now() || pending.attempts <= 0 ||
      !timingSafeEqual(pending.digest, digest(body.code))) {
    if (pending && pending.attempts > 0) pending.attempts--;
    return reply({ error: "設定碼錯誤、過期或已使用，請回後台重新取得。" }, 401);
  }
  pending = undefined;
  return reply({ unlocked: true });
}

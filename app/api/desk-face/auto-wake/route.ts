import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { readDeskFaceAutoWakeEnabled, setDeskFaceAutoWakeEnabled } from "@/lib/nubo-desk-face-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (enabled: boolean, status = 200, error?: string, pairedDesk = false) =>
  NextResponse.json({ enabled, pairedDesk, ...(error ? { error } : {}) }, { status, headers });

export async function GET(request: NextRequest) {
  const [device, admin] = await Promise.all([getGuestDeviceSession(request), getAdminSession(request)]);
  if (!admin && (!device || device.room !== null)) return reply(false, 403);
  try { return reply(await readDeskFaceAutoWakeEnabled(), 200, undefined, device?.room === null); }
  catch { return reply(false, 503, "無法讀取自動迎賓設定。"); }
}

export async function PUT(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return reply(false, 403, "設定來源無效。");
  if (!await getAdminSession(request)) return reply(false, 401, "請先登入管理後台。");
  const body = await request.json().catch(() => null);
  if (typeof body?.enabled !== "boolean") return reply(false, 400, "開關值無效。");
  try { return reply(await setDeskFaceAutoWakeEnabled(body.enabled)); }
  catch { return reply(false, 503, "無法儲存自動迎賓設定。"); }
}

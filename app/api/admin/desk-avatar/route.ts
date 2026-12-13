import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { isDeskAvatarSettings } from "@/lib/nubo-desk-avatar";
import { readDeskAvatarSettings, saveDeskAvatarSettings } from "@/lib/nubo-desk-avatar-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary:"Cookie" };
const reply = (body: object, status = 200) => NextResponse.json(body, {status,headers});

export async function GET(request: NextRequest) {
  if (!await getAdminSession(request)) return reply({error:"請先登入管理後台。"},401);
  try { return reply(await readDeskAvatarSettings()); }
  catch { return reply({error:"無法讀取人形動態設定。"},503); }
}

export async function PUT(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return reply({error:"設定來源無效。"},403);
  if (!await getAdminSession(request)) return reply({error:"請先登入管理後台。"},401);
  const settings: unknown = await request.json().catch(() => null);
  if (!isDeskAvatarSettings(settings)) return reply({error:"人形動態設定格式或數值有誤。"},400);
  try {
    await saveDeskAvatarSettings(settings);
    return reply(settings);
  } catch { return reply({error:"無法儲存人形動態設定。"},503); }
}

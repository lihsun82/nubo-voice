import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { readRoomProfiles, saveRoomProfile } from "@/lib/nubo-room-profiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  if (!await getAdminSession(request)) return NextResponse.json({ error: "請先登入後台" }, { status: 401, headers });
  return NextResponse.json({ rooms: await readRoomProfiles() }, { headers });
}

export async function PUT(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return NextResponse.json({ error: "設定來源無效" }, { status: 403, headers });
  if (!await getAdminSession(request)) return NextResponse.json({ error: "請先登入後台" }, { status: 401, headers });
  try {
    return NextResponse.json(await saveRoomProfile(await request.json()), { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error && error.name === "ZodError" ? "請確認房號與功能設定" : "房間設定儲存失敗",
    }, { status: 400, headers });
  }
}

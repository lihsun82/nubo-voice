import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession, isSameOriginAdminWrite, setGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { createGuestPairingCode } from "@/lib/nubo-device-pairing";
import { readRoomProfile } from "@/lib/nubo-room-profiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isSameOriginAdminWrite(request) || !await getAdminSession(request)) {
    return NextResponse.json({ error: "請先登入後台" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const body = await request.json().catch(() => ({}));
  const room = typeof body.room === "string" ? body.room.trim() : null;
  if (room && !await readRoomProfile(room)) {
    return NextResponse.json({ error: "房間設定不存在" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (body.thisDevice === true) {
    // Both the legacy shortcut and the one-tap flow must respect room bindings.
    const device = await getGuestDeviceSession(request);
    if (!room && device?.room) {
      return NextResponse.json({ error: "這是客房裝置，不能設為櫃檯。" }, { status: 409, headers: { "Cache-Control": "no-store" } });
    }
    if (!room && device?.room === null) {
      return NextResponse.json({ paired: true }, { headers: { "Cache-Control": "no-store" } });
    }
    const response = NextResponse.json({ paired: true }, { headers: { "Cache-Control": "no-store" } });
    await setGuestDeviceSession(response, room);
    return response;
  }
  const code = await createGuestPairingCode(room);
  return NextResponse.json(code, { headers: { "Cache-Control": "no-store" } });
}

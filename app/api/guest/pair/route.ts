import { NextRequest, NextResponse } from "next/server";
import { getGuestDeviceSession, isSameOriginAdminWrite, setGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { consumeGuestPairingCode } from "@/lib/nubo-device-pairing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) {
    return NextResponse.json({ error: "配對來源無效" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const body = await request.json().catch(() => ({}));
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const source = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const device = await getGuestDeviceSession(request);
  const pairing = await consumeGuestPairingCode(code, source, Boolean(device?.room));
  if (!pairing.ok) {
    return NextResponse.json({ error: "配對碼不正確、已過期或嘗試次數過多" }, {
      status: 401, headers: { "Cache-Control": "no-store" },
    });
  }
  const response = NextResponse.json({ paired: true, room: pairing.room }, { headers: { "Cache-Control": "no-store" } });
  await setGuestDeviceSession(response, pairing.room);
  return response;
}

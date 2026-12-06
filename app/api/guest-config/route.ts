import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { readRoomProfile } from "@/lib/nubo-room-profiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const device = await getGuestDeviceSession(request);
  if (!device && !await getAdminSession(request)) {
    return NextResponse.json({ error: "這台平板尚未配對" }, {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const config = await readGuestConfig();
  if (!device?.room) return NextResponse.json({ ...config, room: null }, {
    headers: { "Cache-Control": "no-store" },
  });
  const room = await readRoomProfile(device.room);
  if (!room || !room.enabled) {
    return NextResponse.json({ error: "這間房的 NUBO 尚未啟用" }, {
      status: 409, headers: { "Cache-Control": "no-store" },
    });
  }
  return NextResponse.json({
    ...config,
    revision: Math.max(config.revision, room.revision),
    musicEnabled: room.musicEnabled,
    room: {
      roomNumber: room.roomNumber,
      assistantName: room.assistantName,
      weatherEnabled: room.weatherEnabled,
      lightEnabled: room.lightEnabled,
      weatherLocation: room.weatherLocation,
      lightRoom: room.lightRoom,
      lightDevice: room.lightDevice,
    },
  }, { headers: { "Cache-Control": "no-store" } });
}

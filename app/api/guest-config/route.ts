import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { getNuboRuntimeVersion } from "@/lib/nubo-runtime-version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const runtimeVersion = getNuboRuntimeVersion();
  const headers = {
    "Cache-Control": "no-store",
    "X-Nubo-Runtime-Version": runtimeVersion,
  };
  const device = await getGuestDeviceSession(request);
  if (!device && !await getAdminSession(request)) {
    return NextResponse.json({ error: "這台平板尚未配對" }, {
      status: 401,
      headers,
    });
  }
  const config = await readGuestConfig();
  if (!device?.room) return NextResponse.json({ ...config, runtimeVersion, room: null }, {
    headers,
  });
  const room = await readRoomProfile(device.room);
  if (!room || !room.enabled) {
    return NextResponse.json({ error: "這間房的 NUBO 尚未啟用" }, {
      status: 409, headers,
    });
  }
  return NextResponse.json({
    ...config,
    runtimeVersion,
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
  }, { headers });
}

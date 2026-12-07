import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { resolveNuboVoiceProfile } from "@/lib/nubo-voice-profile-base";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { getNuboRuntimeVersion } from "@/lib/nubo-runtime-version";
import { recordRoomDeviceHeartbeat } from "@/lib/nubo-room-devices";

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
  const webRevision = request.headers.get("x-nubo-web-app") === "1" && (!device || device.room)
    ? (await readWebVoice()).revision : 0;
  if (!device?.room) return NextResponse.json({
    ...config, runtimeVersion, room: null, revision: Math.max(config.revision, webRevision),
    voiceProfile: config.voiceProfile && resolveNuboVoiceProfile(false, config.voiceProfile),
  }, {
    headers,
  });
  const room = await readRoomProfile(device.room);
  if (!room || !room.enabled) {
    return NextResponse.json({ error: "這間房的 NUBO 尚未啟用" }, {
      status: 409, headers,
    });
  }
  try {
    await recordRoomDeviceHeartbeat({
      id: device.id,
      roomNumber: room.roomNumber,
      userAgent: request.headers.get("user-agent") || "",
      runtimeVersion,
    });
  } catch (error) {
    // Connection telemetry must never block the tablet's working config.
    console.warn("[room-device] heartbeat write failed", error);
  }
  return NextResponse.json({
    ...config,
    runtimeVersion,
    revision: Math.max(config.revision, room.revision, webRevision),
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

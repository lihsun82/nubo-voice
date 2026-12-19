import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { resolveNuboVoiceProfile } from "@/lib/nubo-voice-profile-base";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { LIVE_MODEL } from "@/lib/nubo-web-voice";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { getNuboRuntimeVersion } from "@/lib/nubo-runtime-version";
import {sourceKey} from "@/lib/nubo-usage-store";
import { usageSource } from "@/lib/nubo-usage-identity";
import { deviceInfo } from "@/lib/nubo-device-info";
import { recordRoomDeviceHeartbeat } from "@/lib/nubo-room-devices";
import { readDeskAvatarSettings } from "@/lib/nubo-desk-avatar-settings";
import { deskAvatarDefaults } from "@/lib/nubo-desk-avatar";
import { levelForRoom, noteHealth } from "@/lib/nubo-wake-pilot-server";
import { readDeskFaceAutoWakeEnabled } from "@/lib/nubo-desk-face-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The existing 201 pilot reports capability changes only. No device,
// Google Home names, room targets or voice content in diagnostic logs.
let lastPilotLight = "";
export async function GET(request: NextRequest) {
  const runtimeVersion = getNuboRuntimeVersion();
  const headers: Record<string,string> = {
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
  // The front desk has a signed device without a room, even if its owner
  // is logged in. It must never follow the shared room engine revision.
  const [config, shared, deskVoice, x1Avatar] = await Promise.all([
    readGuestConfig(), !device || device.room ? readWebVoice() : null,
    device?.room === null ? readDeskFaceAutoWakeEnabled().then(async allowed => allowed ? (await readWebVoice()).settings : false).catch(() => null) : false,
    // The signed room pairing also covers Chrome, PWA and older X1 shells.
    // The room below must be enabled before we return anything to the client.
    device && (device.room || request.headers.get("x-nubo-surface") === "x1")
      ? readDeskAvatarSettings().catch(() => deskAvatarDefaults) : undefined,
  ]);
  const deskSettings=typeof deskVoice==="object" ? deskVoice : undefined;
  const wake=deskVoice===null ? null : (deskSettings?.enabled??false);
  const motif=(deskSettings??shared?.settings)?.studio?.motif;
  const liveDial=motif?.enabled && (wake || shared?.settings.enabled) ? motif : undefined;
  const sharedRevision = shared?.revision ?? 0;
  const liveVoice = shared?.settings.enabled ? { model: LIVE_MODEL, ...shared.settings } : null;
  const heartbeat = {
    ...usageSource(request,device), runtimeVersion,
    userAgent:request.headers.get("user-agent")||"",
    info:deviceInfo(request.headers.get("user-agent")||"",request.headers),
    phase:request.headers.get("x-nubo-phase")||undefined,
    avatar:request.headers.get("x-nubo-avatar"),
    instant:!!device && request.headers.get("x-nubo-instant")==="2.2",
  };
  headers["X-Nubo-Stats"]=sourceKey(heartbeat.id);
  if (!device?.room && heartbeat.phase) {
    try { await recordRoomDeviceHeartbeat(heartbeat); }
    catch { console.warn("[room-device] heartbeat write failed"); }
  }
  if (!device?.room) return NextResponse.json({
    ...config, liveDial, roomWakeEnabled: false, runtimeVersion, liveVoice, x1Avatar, room: null, revision: Math.max(config.revision, sharedRevision),
    voiceProfile: config.voiceProfile && resolveNuboVoiceProfile(false, config.voiceProfile),
  }, {
    headers: wake === null ? headers : { ...headers, "X-Nubo-Auto-Wake": wake ? "1" : "0" },
  });
  const room = await readRoomProfile(device.room);
  if (!room || !room.enabled) {
    return NextResponse.json({ error: "這間房的 NUBO 尚未啟用" }, {
      status: 409, headers,
    });
  }
  const pilot = config.roomWakeEnabled && liveVoice ? await levelForRoom(device.room) : undefined;
  if (pilot && device.room === "201" && request.headers.get("x-nubo-surface") === "x1") {
    const value = request.headers.get("x-nubo-light-bridge") ?? "";
    const bridge = ["bound","unbound","unavailable","missing","web"].includes(value) ? value : "unknown";
    const status = `enabled=${room.lightEnabled} bridge=${bridge}`;
    if (lastPilotLight !== status) {
      lastPilotLight = status;
      console.info("[room-light-pilot]", status);
    }
  }
  noteHealth(device.room, headers["X-Nubo-Stats"], pilot ? request.headers.get("x-nubo-wake-health") : null);
  try {
    await recordRoomDeviceHeartbeat({
      ...heartbeat, roomNumber: room.roomNumber,
      // Report only that the UI loaded. No microphone state, trigger events or words.
      wakePanel: !config.roomWakeEnabled || !liveVoice ? "disabled" : request.headers.get("x-nubo-wake-panel")==="ready" ? "ready" : "pending",
      youtubePanel: !room.musicEnabled ? "disabled" : request.headers.get("x-nubo-youtube") === "ready" ? "ready" : "pending",
    });
  } catch (error) {
    // Connection telemetry must never block the tablet's working config.
    console.warn("[room-device] heartbeat write failed", error);
  }
  return NextResponse.json({
    ...config, liveDial,
    ...(pilot ? {wake201:pilot} : {}),
    runtimeVersion,
    liveVoice,
    x1Avatar,
    revision: Math.max(config.revision, room.revision, sharedRevision),
    musicEnabled: room.musicEnabled,
    roomWakeEnabled: config.roomWakeEnabled && Boolean(liveVoice),
    roomWakePhrase: config.roomWakeEnabled && liveVoice ? config.roomWakePhrase : undefined,
    wakeWords: liveVoice ? [] : config.wakeWords,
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

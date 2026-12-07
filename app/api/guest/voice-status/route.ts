import { NextRequest, NextResponse } from "next/server";
import { getGuestDeviceSession, isSameOriginRequest } from "@/lib/nubo-admin-auth";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { ROOM_VOICE_FAILURES } from "@/lib/nubo-room-voice-status";

export async function POST(request: NextRequest) {
  const empty = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
  if (!isSameOriginRequest(request)) return empty(403);
  const stage = ROOM_VOICE_FAILURES.find(value => value === request.headers.get("x-nubo-voice-stage"));
  if (!stage || Number(request.headers.get("content-length")) !== 0 || request.headers.has("transfer-encoding")) return empty(400);
  const device = await getGuestDeviceSession(request);
  if (!device?.room || !(await readRoomProfile(device.room))?.enabled) return empty(403);
  console.warn("[nubo-room-voice]", stage);
  return empty(204);
}

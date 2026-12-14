import { NextRequest, NextResponse } from "next/server";
import { getGuestDeviceSession, isSameOriginRequest } from "@/lib/nubo-admin-auth";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { levelForRoom } from "@/lib/nubo-wake-pilot-server";
import { supportedWakeMatches, pilotWakeMatches } from "@/lib/nubo-room-wake-server";

export const runtime = "nodejs";
const headers={"Cache-Control":"private, no-store"};
const deny=(status:number)=>NextResponse.json({ok:false},{status,headers});

// The server chooses the phrase. Clients cannot override the administrator or send audio.
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return deny(403);
  const device=await getGuestDeviceSession(request);
  if (!device?.room || request.headers.get("x-nubo-voice-room")!==device.room) return deny(403);
  const [profile,config,live]=await Promise.all([readRoomProfile(device.room),readGuestConfig(),readWebVoice()]);
  if (!profile?.enabled || !config.roomWakeEnabled || !live.settings.enabled) return deny(403);
  const body=await request.json().catch(()=>null);
  if (!body || typeof body!=="object" || Array.isArray(body) || Object.keys(body).length) return deny(400);
  const phrase=config.roomWakePhrase;
  const level=request.headers.get("x-nubo-wake-engine")==="2" ? await levelForRoom(device.room) : undefined;
  const matches=level ? pilotWakeMatches(phrase) : supportedWakeMatches(phrase);
  if (!matches.length) return deny(422);
  return NextResponse.json({phrase,matches,...(level ? {level} : {})},{headers});
}

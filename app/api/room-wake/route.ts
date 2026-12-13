import { NextRequest, NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getGuestDeviceSession, isSameOriginRequest } from "@/lib/nubo-admin-auth";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { roomWakeMatches } from "@/lib/nubo-wake-words";

export const runtime = "nodejs";
const headers={"Cache-Control":"private, no-store"};
const deny=(status:number)=>NextResponse.json({ok:false},{status,headers});
const tokens = new Set(readFileSync(join(process.cwd(),"public/room-wake-v1/tokens.txt"),"utf8")
  .trim().split(/\r?\n/).map(line=>line.split(" ")[0]));

// Only the configured phrase index is accepted. No microphone input belongs here.
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return deny(403);
  const device=await getGuestDeviceSession(request);
  if (!device?.room || request.headers.get("x-nubo-voice-room")!==device.room) return deny(403);
  const [profile,config,live]=await Promise.all([readRoomProfile(device.room),readGuestConfig(),readWebVoice()]);
  if (!profile?.enabled || !config.roomWakeEnabled || !live.settings.enabled) return deny(403);
  const body=await request.json().catch(()=>null);
  if (!body || Object.keys(body).length!==1 || !Number.isInteger(body.index)) return deny(400);
  const phrase=config.wakeWords[body.index];
  if (!phrase) return deny(400);
  const matches=roomWakeMatches(phrase).filter(row=>row.every(phone=>tokens.has(phone)));
  if (!matches.length) return deny(422);
  return NextResponse.json({phrase,matches},{headers});
}

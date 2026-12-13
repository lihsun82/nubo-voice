import { NextRequest, NextResponse } from "next/server";
import { getGuestDeviceSession, isSameOriginRequest } from "@/lib/nubo-admin-auth";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { searchHighQualityYouTubeVideo } from "@/lib/youtube-quality-search";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const failure = (status: number) => NextResponse.json({ ok: false }, { headers, status });

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return failure(403);
  const device = await getGuestDeviceSession(request);
  if (!device?.room || request.headers.get("x-nubo-voice-room") !== device.room) return failure(403);
  const room = await readRoomProfile(device.room);
  if (!room?.enabled || !room.musicEnabled) return failure(403);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.query !== "string" ||
      Object.keys(body).some(k=>k!=="query" && k!=="previous")) return failure(400);
  const previous=body.previous;
  if(previous!==undefined && (!Array.isArray(previous) || !previous.length || previous.length>8 ||
    previous.some(t=>!t || typeof t.videoId!=="string" || !/^[\w-]{11}$/.test(t.videoId) ||
      typeof t.title!=="string" || !t.title.trim() || t.title.length>180 || Object.keys(t).length!==2))) return failure(400);
  const query = body.query.trim();
  if (!query || query.length > 160) return failure(400);
  try {
    const songKey=(s:string)=>s.normalize("NFKC").toLowerCase()
      .replace(/official\s*(?:music\s*)?(?:video|audio|mv)|官方(?:音源|mv)|lyrics?\s*video/giu,"")
      .replace(/[\p{P}\p{Z}\p{S}]/gu,"");
    // An alternate upload of the same track is not a useful next song.
    const { videoId, title, channelTitle } = await searchHighQualityYouTubeVideo(query,
      previous ? (id,name)=>previous.some((t:{videoId:string;title:string})=>
        t.videoId===id || songKey(t.title)===songKey(name)) : undefined);
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return failure(404);
    return NextResponse.json({ ok: true, videoId, title: (title || query).slice(0,180), channel: (channelTitle||"").slice(0,100) }, { headers });
  } catch {
    return failure(502);
  }
}

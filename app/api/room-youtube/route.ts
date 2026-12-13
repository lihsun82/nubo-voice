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
  if (!body || typeof body.query !== "string" || Object.keys(body).length !== 1) return failure(400);
  const query = body.query.trim();
  if (!query || query.length > 160) return failure(400);
  try {
    const { videoId, title } = await searchHighQualityYouTubeVideo(query);
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return failure(404);
    return NextResponse.json({ ok: true, videoId, title: (title || query).slice(0,180) }, { headers });
  } catch {
    return failure(502);
  }
}

import {trialPass} from "@/lib/desk-live-pass";
import { randomBytes } from "node:crypto";
import { unseal, addDeskGaze } from "@/lib/nubo-desk-r2";
import type { NextRequest } from "next/server";
import { getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { readDeskFaceAutoWakeEnabled } from "@/lib/nubo-desk-face-settings";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { avatarCanvas } from "@/lib/nubo-avatar-canvas";
import { deskRenderer } from "@/lib/nubo-desk-renderer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const headers = new Headers({
    "Cache-Control": "private, no-store", Vary: "Cookie", "X-Frame-Options": "SAMEORIGIN",
    "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer", "Permissions-Policy": "microphone=(), camera=(), geolocation=()",
  });
  try {
    const paired = await getGuestDeviceSession(request);
    const trial = !paired && request.headers.get("sec-fetch-dest")==="iframe" &&
      request.headers.get("sec-fetch-site")==="same-origin" && request.nextUrl.searchParams.get("surface")!=="x1"
      ? trialPass(request) : null;
    const device = paired ?? trial;
    const denied = () => new Response(null, {status:403,headers});
    if (!device) return denied();
    const roomDisplay = request.nextUrl.searchParams.get("surface") === "x1";
    if (roomDisplay) {
      // Rendering is a separate capability from desk camera and Live access.
      // Only the signed pairing selects the room. A native flag never grants access.
      if (request.headers.get("sec-fetch-dest") !== "iframe" ||
          request.headers.get("sec-fetch-site") !== "same-origin") return denied();
      if (device.room !== null && (!device.room || !(await readRoomProfile(device.room))?.enabled)) return denied();
    } else if (device.room !== null || (!trial && !await readDeskFaceAutoWakeEnabled()) || !(await readWebVoice()).settings.enabled) {
      return denied();
    }
    const code = await unseal();
    const r2 = roomDisplay ? null : addDeskGaze(code);
    const nonce = randomBytes(18).toString("base64");
    headers.set("Content-Type","text/html; charset=utf-8");
    headers.set("Content-Security-Policy", `default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; img-src data:; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`);
    return new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
      <title>NUBO V5</title><style nonce="${nonce}">html,body,canvas{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;display:block}</style>
      <canvas id="avatar" width="600" height="600"></canvas>
      <script nonce="${nonce}">${r2?.code ?? code}\n${roomDisplay ? avatarCanvas : ""}\n${r2?.renderer ?? deskRenderer}</script></html>`,{headers});
  } catch {
    console.warn("[desk-v5] renderer unavailable, retaining orb");
    return new Response(null, {status:503,headers});
  }
}

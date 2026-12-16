import { randomBytes, createDecipheriv } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { NextRequest } from "next/server";
import { getAdminSession, getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { readDeskFaceAutoWakeEnabled } from "@/lib/nubo-desk-face-settings";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { withSeatedSpeech } from "@/lib/nubo-desk-seated-speech";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { avatarCanvas } from "@/lib/nubo-avatar-canvas";
import { deskRenderer } from "@/lib/nubo-desk-renderer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let program: string | undefined;

async function unseal() {
  if (program) return program;
  const key = Buffer.from(process.env.NUBO_DESK_V5_KEY || "", "hex");
  const file = await readFile(path.join(process.cwd(), "assets", "desk-v5.sealed"));
  const decipher = createDecipheriv("aes-256-gcm", key, file.subarray(0,12));
  decipher.setAAD(Buffer.from("ainubo/desk-v5/1"));
  decipher.setAuthTag(file.subarray(12,28));
  const bytes = Buffer.concat([decipher.update(file.subarray(28)),decipher.final()]);
  program = withSeatedSpeech(gunzipSync(bytes, {maxOutputLength: 3_000_000}).toString("utf8"));
  return program;
}

export async function GET(request: NextRequest) {
  const headers = new Headers({
    "Cache-Control": "private, no-store", Vary: "Cookie", "X-Frame-Options": "SAMEORIGIN",
    "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer", "Permissions-Policy": "microphone=(), camera=(), geolocation=()",
  });
  try {
    const device = await getGuestDeviceSession(request);
    const denied = () => new Response(null, {status:403,headers});
    if (request.nextUrl.searchParams.get("surface") === "x1") {
      // The visual-only embed also supports the signed owner's mobile preview.
      // A paired device takes precedence, including a disabled room.
      if (request.headers.get("sec-fetch-dest") !== "iframe" ||
          request.headers.get("sec-fetch-site") !== "same-origin") return denied();
      if (!device) {
        if (!await getAdminSession(request)) return denied();
      } else if (device.room !== null && (!device.room || !(await readRoomProfile(device.room))?.enabled)) return denied();
    } else if (!device || device.room !== null || !await readDeskFaceAutoWakeEnabled() || !(await readWebVoice()).settings.enabled) {
      return denied();
    }
    const code = await unseal();
    const nonce = randomBytes(18).toString("base64");
    headers.set("Content-Type","text/html; charset=utf-8");
    headers.set("Content-Security-Policy", `default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; img-src data:; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`);
    return new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
      <title>NUBO V5</title><style nonce="${nonce}">html,body,canvas{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;display:block}</style>
      <canvas id="avatar" width="600" height="600"></canvas>
      <script nonce="${nonce}">${code}\n${avatarCanvas}\n${deskRenderer}</script></html>`,{headers});
  } catch {
    console.warn("[desk-v5] renderer unavailable, retry pending");
    return new Response(null, {status:503,headers});
  }
}

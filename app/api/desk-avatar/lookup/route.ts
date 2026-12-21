import type {NextRequest} from "next/server";
import {getGuestDeviceSession} from "@/lib/nubo-admin-auth";
import {readDeskFaceAutoWakeEnabled} from "@/lib/nubo-desk-face-settings";
import {readWebVoice} from "@/lib/nubo-web-voice-server";
import {lookupClip} from "@/lib/nubo-lookup-asset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request:NextRequest) {
  const device = await getGuestDeviceSession(request);
  if (!device || device.room !== null || !await readDeskFaceAutoWakeEnabled() ||
      !(await readWebVoice()).settings.enabled)
    return new Response(null,{status:403,headers:{"Cache-Control":"private, no-store"}});
  return lookupClip();
}

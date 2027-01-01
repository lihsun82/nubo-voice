import {jj1Pass} from "@/lib/jj1-access";
import {trialPass} from "@/lib/desk-live-pass";
import {deskAvatarDefaults} from "@/lib/nubo-desk-avatar";
import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { isDeskMicMode, type DeskMicMode } from "@/lib/nubo-desk-speech";
import { readDeskMicMode, saveDeskMicMode, readAbsenceSeconds, saveAbsenceSeconds, validAbsenceSeconds, readDeskFaceAutoWakeEnabled, setDeskFaceAutoWakeEnabled } from "@/lib/nubo-desk-face-settings";

import { isVisionSettings, type VisionSettings } from "@/lib/nubo-vision-settings";
import { readVisionSettings, saveVisionSettings } from "@/lib/nubo-desk-face-settings";
import { readDeskAvatarSettings } from "@/lib/nubo-desk-avatar-settings";
import type { DeskAvatarSettings } from "@/lib/nubo-desk-avatar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (enabled: boolean, status = 200, error?: string, pairedDesk = false, absenceSeconds = 6, avatar?: DeskAvatarSettings, micMode?:DeskMicMode, vision?:VisionSettings) =>
  NextResponse.json({ enabled, pairedDesk, absenceSeconds, avatar, micMode, vision, ...(error ? { error } : {}) }, { status, headers });

export async function GET(request: NextRequest) {
  const [device, admin] = await Promise.all([getGuestDeviceSession(request), getAdminSession(request)]);
  if (!device && (trialPass(request)||jj1Pass(request)?.voice)) return reply(true,200,undefined,true,15,deskAvatarDefaults,"smart",{enabled:true,sensitivity:"normal",suppress:true});
  if (!admin && (!device || device.room !== null)) return reply(false, 403);
  try {
    // A missing or damaged animation preference must never disable face detection.
    const [enabled,seconds,avatar,micMode,vision] = await Promise.all([
      readDeskFaceAutoWakeEnabled(), readAbsenceSeconds(),
      device?.room === null ? readDeskAvatarSettings().catch(() => undefined) : undefined, readDeskMicMode(), readVisionSettings(),
    ]);
    const result = reply(enabled,200,undefined,device?.room === null,seconds,avatar,micMode,vision);
    if (admin && device?.room) result.headers.set("X-Nubo-Room-Device", "1");
    return result;
  }
  catch { return reply(false, 503, "無法讀取自動迎賓設定。"); }
}

export async function PUT(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return reply(false, 403, "設定來源無效。");
  if (!await getAdminSession(request)) return reply(false, 401, "請先登入管理後台。");
  const body = await request.json().catch(() => null);
  try {
    if (!body || Object.keys(body).length!==1) return reply(false,400,"請一次調整一項設定。");
    if (isVisionSettings(body.vision)) {
      await saveVisionSettings(body.vision);
      return reply(await readDeskFaceAutoWakeEnabled(),200,undefined,false,await readAbsenceSeconds(),undefined,undefined,body.vision);
    }
    if (isDeskMicMode(body.micMode)) {
      await saveDeskMicMode(body.micMode);
      return reply(await readDeskFaceAutoWakeEnabled(),200,undefined,false,await readAbsenceSeconds(),undefined,body.micMode);
    }
    if (typeof body?.enabled === "boolean" && body.absenceSeconds === undefined) {
      return reply(await setDeskFaceAutoWakeEnabled(body.enabled), 200, undefined, false, await readAbsenceSeconds());
    }
    if (validAbsenceSeconds(body?.absenceSeconds) && body.enabled === undefined) {
      await saveAbsenceSeconds(body.absenceSeconds);
      return reply(await readDeskFaceAutoWakeEnabled(), 200, undefined, false, body.absenceSeconds);
    }
    return reply(false, 400, "請選擇有效的收音模式、迎賓開關或 3 至 15 秒的整數。");
  }
  catch { return reply(false, 503, "無法儲存自動迎賓設定。"); }
}

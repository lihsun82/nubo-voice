import { createHash } from "node:crypto";
import { isDeskHealth, type DeskReport } from "@/lib/nubo-desk-health";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, getGuestDeviceSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { isDeskMicMode, type DeskMicMode } from "@/lib/nubo-desk-speech";
import { readDeskMicMode, saveDeskMicMode, readAbsenceSeconds, saveAbsenceSeconds, validAbsenceSeconds, readDeskFaceAutoWakeEnabled, setDeskFaceAutoWakeEnabled } from "@/lib/nubo-desk-face-settings";

import { readDeskAvatarSettings } from "@/lib/nubo-desk-avatar-settings";
import type { DeskAvatarSettings } from "@/lib/nubo-desk-avatar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (enabled: boolean, status = 200, error?: string, pairedDesk = false, absenceSeconds = 6, avatar?: DeskAvatarSettings, micMode?:DeskMicMode) =>
  NextResponse.json({ enabled, pairedDesk, absenceSeconds, avatar, micMode, ...(error ? { error } : {}) }, { status, headers });

// One short-lived entry per signed desk on this process. No image, room
// number, call activity, device cookie or face detection result is stored.
const desks = new Map<string, DeskReport>();
const deskKey = (id: string) => createHash("sha256").update("desk-health:" + id).digest("hex").slice(0, 8);

export async function GET(request: NextRequest) {
  const [device, admin] = await Promise.all([getGuestDeviceSession(request), getAdminSession(request)]);
  if (!admin && (!device || device.room !== null)) return reply(false, 403);
  try {
    // A missing or damaged animation preference must never disable face detection.
    const [enabled,seconds,avatar,micMode] = await Promise.all([
      readDeskFaceAutoWakeEnabled(), readAbsenceSeconds(),
      device?.room === null ? readDeskAvatarSettings().catch(() => undefined) : undefined, readDeskMicMode(),
    ]);
    const now = Date.now();
    const key = device?.room === null ? deskKey(device.id) : null;
    const state = request.headers.get("x-nubo-desk-health");
    for (const [id, report] of desks) if (now - report.seen > 60_000) desks.delete(id);
    if (enabled && key && isDeskHealth(state)) {
      if (desks.get(key)?.state !== state && (state === "running" || state === "permission" || state === "camera" || state === "engine" || state === "stalled")) {
        console.info("[desk-camera] state=%s",state);
      }
      desks.set(key, { key, state, seen: now });
    }
    if (admin && request.headers.get("x-nubo-desk-panel") === "1") {
      const live = (await readWebVoice()).settings.enabled;
      return NextResponse.json({
        enabled, micMode, absenceSeconds:seconds, pairedDesk:!!key, live,
        role: device?.room ? "room" : key ? "desk" : "preview",
        key, reports: enabled && live ? Array.from(desks.values()) : [], now,
      }, { headers });
    }
    return reply(enabled,200,undefined,device?.room === null,seconds,avatar,micMode);
  }
  catch { return reply(false, 503, "無法讀取自動迎賓設定。"); }
}

export async function PUT(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return reply(false, 403, "設定來源無效。");
  if (!await getAdminSession(request)) return reply(false, 401, "請先登入管理後台。");
  const body = await request.json().catch(() => null);
  try {
    if (!body || Object.keys(body).length!==1) return reply(false,400,"請一次調整一項設定。");
    if (isDeskMicMode(body.micMode)) {
      await saveDeskMicMode(body.micMode);
      return reply(await readDeskFaceAutoWakeEnabled(),200,undefined,false,await readAbsenceSeconds(),undefined,body.micMode);
    }
    if (typeof body?.enabled === "boolean" && body.absenceSeconds === undefined) {
      const enabled = await setDeskFaceAutoWakeEnabled(body.enabled);
      if (!enabled) desks.clear();
      return reply(enabled, 200, undefined, false, await readAbsenceSeconds());
    }
    if (validAbsenceSeconds(body?.absenceSeconds) && body.enabled === undefined) {
      await saveAbsenceSeconds(body.absenceSeconds);
      return reply(await readDeskFaceAutoWakeEnabled(), 200, undefined, false, body.absenceSeconds);
    }
    return reply(false, 400, "請選擇有效的收音模式、迎賓開關或 3 至 15 秒的整數。");
  }
  catch { return reply(false, 503, "無法儲存自動迎賓設定。"); }
}

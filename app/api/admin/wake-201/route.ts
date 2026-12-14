import {NextRequest, NextResponse} from "next/server";
import {getAdminSession, getGuestDeviceSession, isSameOriginAdminWrite} from "@/lib/nubo-admin-auth";
import {activeReports, readPilot, savePilot, pilotSchema} from "@/lib/nubo-wake-pilot-server";
import {readGuestConfig} from "@/lib/nubo-guest-config-server";
import {readRoomProfile} from "@/lib/nubo-room-profiles";
import {readWebVoice} from "@/lib/nubo-web-voice-server";
import {pilotConnections} from "@/lib/nubo-usage-store";
import {PILOT_ROOM} from "@/lib/nubo-wake-pilot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function reply(body: object, status=200) {
  return NextResponse.json(body, {status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
}

export async function GET(request: NextRequest) {
  if (!await getAdminSession(request)) return reply({error:"請先登入後台"},401);
  try {
    const [settings,device,config,live,room] = await Promise.all([
      readPilot(),getGuestDeviceSession(request),readGuestConfig(),readWebVoice(),readRoomProfile(PILOT_ROOM)
    ]);
    const blocked = !room?.enabled ? "201 房未啟用" : !live.settings.enabled ? "共用即時語音已關閉" :
      !config.roomWakeEnabled ? "全館客房語音喚醒已關閉" : "";
    let connections=null;
    try { connections=pilotConnections(); } catch { /* Keep the controls usable if reporting fails. */ }
    return reply({settings, blocked, connections, phrase:config.roomWakePhrase, here:device?.room===PILOT_ROOM,
      devices: blocked || !settings.enabled ? [] : activeReports()});
  } catch { return reply({error:"無法讀取 201 房測試設定"},503); }
}

export async function PUT(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return reply({error:"設定來源無效"},403);
  if (!await getAdminSession(request)) return reply({error:"請先登入後台"},401);
  const data = pilotSchema.safeParse(await request.json().catch(()=>null));
  if (!data.success) return reply({error:"請指定開關與第 1 至 5 段靈敏度"},400);
  try { return reply({settings:await savePilot(data.data)}); }
  catch { return reply({error:"無法儲存，請重新確認 201 房設定"},503); }
}

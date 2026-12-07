import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { readWebVoice, saveWebVoice, webVoiceSchema } from "@/lib/nubo-web-voice-server";

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers });

export async function GET(request: NextRequest) {
  if (!await getAdminSession(request)) return fail(401, "請重新登入管理後台。");
  return NextResponse.json(await readWebVoice(), { headers });
}

export async function PUT(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return fail(403, "設定來源無效。");
  if (!await getAdminSession(request)) return fail(401, "請重新登入管理後台。");
  const parsed = webVoiceSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, "請確認共用聲線與微調數值。");
  try {
    return NextResponse.json(await saveWebVoice(parsed.data), { headers });
  } catch {
    return fail(503, "設定未儲存，請稍後再試。");
  }
}

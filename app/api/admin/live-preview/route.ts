import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { isLiveSettings, LIVE_MODEL, type LiveSettings } from "@/app/admin/live-preview";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const error = (status: number, message: string) =>
  NextResponse.json({ error: message }, { status, headers });

// Live supports voice selection at session creation. Delivery hints belong in
// instructions, not in Realtime-only speed fields or the shared room profile.
function instructions({ voice, speed, perceivedPitch, brightness, cadence }: LiveSettings) {
  return [
    "你是 NUBO 的 AI 語音試講助手。等使用者先開口，用一兩句話直接回應。",
    "預設用台灣華語，英文用自然美式口音。跟隨使用者切換語言。",
    voice === "gleam" ? "用放鬆、俐落的北美女聲，語氣親切，略帶笑意，像面對面聊天。" : "保留所選女聲的聲線，語氣溫和自然。",
    "語速約為日常對話的 " + speed.toFixed(2) + " 倍，數字和房號要清楚。",
    "感知音高 " + perceivedPitch + "（-30 低到 30 高，0 為本音），明亮度 " + brightness + "（-8 柔暗到 8 明亮）。",
    "頓挫感 " + cadence + "（0 平順到 100 重點明顯），句尾自然收束，避免播報腔。",
    "僅供試聽，不要朗讀參數。沒有後端或工具，不要委派任務。不可查詢個資、報即時房況或宣稱已完成任何操作。",
  ].join("\n");
}

export async function POST(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) return error(403, "請從 NUBO 管理後台開始試講。");
  if (!await getAdminSession(request)) return error(401, "請重新登入管理後台。");
  if (!request.headers.get("content-type")?.startsWith("application/json")) return error(415, "試講格式有誤。");
  if (Number(request.headers.get("content-length")) > 65536) return error(413, "連線資料過大。");
  const body = await request.json().catch(() => null);
  const sdp = body?.sdp;
  if (typeof sdp !== "string" || sdp.length > 64000 || !/^v=0\r?\n/.test(sdp) ||
      !/^m=audio /m.test(sdp) || !/^m=application /m.test(sdp) || !isLiveSettings(body.settings)) {
    return error(400, "試講參數或語音連線資料有誤。");
  }
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return error(503, "伺服器尚未設定 OpenAI 金鑰。");
  try {
    // Never forward user-defined instructions, transport, tools or model names.
    const response = await fetch("https://api.openai.com/v1/live/sessions", {
      method: "POST", cache: "no-store", redirect: "error",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      body: JSON.stringify({
        session: {
          model: LIVE_MODEL, audio: { output: { voice: body.settings.voice } },
          instructions: instructions(body.settings), store: false, delegation: { type: "client" },
          client: { data_channel: { allowed_client_events: ["session.close"] } },
        },
        transport: { type: "webrtc", sdp },
      }),
    });
    if (response.status === 429) return error(429, "試講額度或同時連線數已達上限，請稍後再試。");
    if ([401, 403, 404].includes(response.status)) {
      return error(502, "無法使用 GPT-Live-1.1，請確認 OpenAI 專案金鑰與模型權限。");
    }
    if (!response.ok) return error(502, "GPT-Live-1.1 未能建立試講連線，請稍後再試。");
    const { transport } = await response.json();
    if (transport?.type !== "webrtc" || typeof transport.sdp !== "string" || !transport.sdp.startsWith("v=0")) {
      return error(502, "語音服務未回傳有效連線。");
    }
    return new NextResponse(transport.sdp, { headers: { ...headers, "Content-Type": "application/sdp" } });
  } catch {
    return error(502, "語音服務未回應，請檢查網路後重試。");
  }
}

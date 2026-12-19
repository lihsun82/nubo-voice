import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession, isSameOriginAdminWrite } from "@/lib/nubo-admin-auth";
import { DEFAULT_DELIVERY } from "@/lib/nubo-web-voice";
import { webVoiceSchema } from "@/lib/nubo-web-voice-server";
import { previewAudio } from "@/lib/nubo-voice-demo";

export const runtime="nodejs";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const fail=(status:number,error:string)=>NextResponse.json({error},{status,headers});
const payload=z.object({settings:webVoiceSchema,sample:z.enum(["zh","nan","en","ja","ko","vi","hum"])}).strict();
let active=0;
const starts:number[]=[];
export async function POST(req:NextRequest) {
  if(!isSameOriginAdminWrite(req))return fail(403,"試聽來源無效。");
  if(!await getAdminSession(req))return fail(401,"請重新登入後台。");
  if(!req.headers.get("content-type")?.startsWith("application/json") ||
    Number(req.headers.get("content-length"))>8192)return fail(400,"試聽格式錯誤。");
  const result=payload.safeParse(await req.json().catch(()=>null));
  if(!result.success || !result.data.settings.enabled)return fail(400,"請確認聲線及試聽設定。");
  const key=process.env.OPENAI_API_KEY?.trim();
  if(!key)return fail(503,"語音服務尚未就緒。");
  const now=Date.now();
  while(starts.length && starts[0]<=now-60000)starts.shift();
  if(active>=2||starts.length>=12)return fail(429,"試聽頻率較高，請稍後再試。");
  ++active;starts.push(now);
  try {
    const {settings,sample}=result.data;
    const bytes=await previewAudio(key,{...settings,delivery:settings.delivery??DEFAULT_DELIVERY},sample,req.signal);
    return new NextResponse(bytes,{headers:{...headers,"Content-Type":"audio/wav"}});
  } catch {
    return fail(502,"本次未取得試聽音訊，請稍後重試或換一款聲線。");
  } finally {--active;}
}

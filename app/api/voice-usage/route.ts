import {NextRequest, NextResponse} from "next/server";
import {getAdminSession, getGuestDeviceSession, isSameOriginRequest} from "@/lib/nubo-admin-auth";
import {readRoomProfile} from "@/lib/nubo-room-profiles";
import {usageSource} from "@/lib/nubo-usage-identity";
import {parseReport, recordMetric,sourceKey} from "@/lib/nubo-usage-store";

export const runtime="nodejs";
const reply=(status:number)=>new NextResponse(null,{status,headers:{"Cache-Control":"private, no-store"}});
const budgets=new Map<string,{start:number;n:number}>();
function allowed(key:string) {
  const now=Date.now();
  if(budgets.size>512) for(const [k,v] of budgets) if(now-v.start>=60000) budgets.delete(k);
  let b=budgets.get(key);
  if(!b || now-b.start>=60000){ b={start:now,n:0}; budgets.set(key,b); }
  return ++b.n<=100;
}
export async function POST(request:NextRequest) {
  if(!isSameOriginRequest(request) || request.headers.get("x-nubo-web-app")!=="1") return reply(403);
  if(request.headers.get("content-type")?.split(";")[0]!=="application/json") return reply(415);
  if(Number(request.headers.get("content-length"))>192) return reply(413);
  const device=await getGuestDeviceSession(request);
  if(!device && !await getAdminSession(request)) return reply(401);
  const src=usageSource(request,device);
  if(!allowed(sourceKey(src.id))) return reply(429);
  if(device?.room && !(await readRoomProfile(device.room))?.enabled) return reply(403);
  const event=parseReport(await request.json().catch(()=>null));
  if(!event) return reply(400);
  try {
    const result=await recordMetric(src,event.event,event.metric);
    return reply(result==="limited"?429:204);
  } catch { return reply(503); }
}

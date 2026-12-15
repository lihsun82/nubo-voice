import {NextRequest, NextResponse} from "next/server";
import {getAdminSession, getGuestDeviceSession, isSameOriginRequest} from "@/lib/nubo-admin-auth";
import {readRoomProfiles} from "@/lib/nubo-room-profiles";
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
// Share only overlapping reads. The next batch still checks the current room file.
let current:ReturnType<typeof readRoomProfiles>|undefined;
async function enabled(room:string){
  current??=readRoomProfiles().finally(()=>{current=undefined;});
  return (await current).some(profile=>profile.roomNumber===room&&profile.enabled);
}
export async function POST(request:NextRequest) {
  if(!isSameOriginRequest(request) || request.headers.get("x-nubo-web-app")!=="1") return reply(403);
  if(request.headers.get("content-type")?.split(";")[0]!=="application/json") return reply(415);
  if(Number(request.headers.get("content-length"))>192) return reply(413);
  const device=await getGuestDeviceSession(request);
  if(!device && !await getAdminSession(request)) return reply(401);
  const src=usageSource(request,device);
  const binding=request.headers.get("x-nubo-stats");
  if(binding && binding!==sourceKey(src.id))return reply(409);
  if(!allowed(sourceKey(src.id))) return reply(429);
  if(device?.room && !await enabled(device.room)) return reply(403);
  const reader=request.body?.getReader();
  if(!reader)return reply(400);
  const buffer=new Uint8Array(192);
  let size=0,raw:unknown;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(size+value.length>buffer.length){void reader.cancel();return reply(413);}
      buffer.set(value,size);size+=value.length;
    }
    raw=JSON.parse(new TextDecoder().decode(buffer.subarray(0,size)));
  } catch{return reply(400);}
  const event=parseReport(raw);
  if(!event) return reply(400);
  if((event.metric==="deskQuiet" || event.metric==="deskBlocked") && src.role!=="desk") return reply(403);
  try {
    const pilot=device?.room==="201" && event.metric==="call" ? request.headers.get("x-nubo-201-connected") : null;
    const trigger=event.metric==="call" ? request.headers.get("x-nubo-call-trigger") : null;
    const saved=await recordMetric(src,event.event,event.metric,Date.now(),pilot,trigger);
    if (saved==="saved" && src.role==="desk") {
      if (event.metric==="deskBlocked") console.info("[desk-wake] repeat suppressed");
      if (event.metric==="deskQuiet") console.info("[desk-wake] greeting ended without recognized speech");
      if (trigger==="face" || trigger==="button") console.info("[desk-wake] connected",trigger);
    }
    return reply(204);
  } catch { return reply(503); }
}

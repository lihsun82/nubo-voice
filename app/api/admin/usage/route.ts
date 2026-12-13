import {NextRequest,NextResponse} from "next/server";
import {getAdminSession,isSameOriginAdminWrite} from "@/lib/nubo-admin-auth";
import {readRoomDeviceStatuses} from "@/lib/nubo-room-devices";
import {readRoomProfiles} from "@/lib/nubo-room-profiles";
import {usageHealth,readMonths,readDays,readLabels,changeLabel} from "@/lib/nubo-usage-store";
import {taipeiTime,type UsageSnapshot} from "@/lib/nubo-usage";
import {z} from "zod";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store",Vary:"Cookie"};
const empty=(status:number)=>new NextResponse(null,{status,headers});

const count=z.number().int().nonnegative().max(100000000);
const archiveSchema=z.object({from:z.string().datetime(),to:z.string().datetime(),calls:count,closed:count,places:count,music:count,lookups:count,lookupErrors:count,weather:count,info:count,orders:count,service:count}).strict();
function readArchive(){
  try {
    const parsed=archiveSchema.safeParse(JSON.parse(process.env.NUBO_USAGE_BASELINE||"null"));
    if(parsed.success && Date.now()-Date.parse(parsed.data.to)<30*86400000)return parsed.data;
  }catch{}
}
export async function GET(req:NextRequest) {
  if(!await getAdminSession(req)) return empty(401);
  try {
    const now=Date.now();
    const health=usageHealth(now);
    const unchanged=req.headers.get("x-nubo-revision")===health.revision;
    const [devices,labels,days,profiles]=await Promise.all([
      readRoomDeviceStatuses(true),readLabels(),unchanged?[]:readDays(now),readRoomProfiles()
    ]);
    const result:UsageSnapshot={
      health,unchanged,months:unchanged?[]:readMonths(days,now),archive:readArchive(),
      today:taipeiTime(now).date,at:new Date(now).toISOString(),days,
      rooms:profiles.filter(r=>r.enabled).map(r=>r.roomNumber),
      devices:devices.filter(d=>d.role!=="admin" || Date.parse(d.lastSeenAt)>now-30*86400000).map(d=>{
        const label=labels[d.deviceKey];
        return {key:d.deviceKey,room:d.roomNumber,role:d.role||"room",
          brand:label?.brand||d.info?.brand||"",model:label?.model||d.info?.model||"",
          os:d.info?.os||"",client:d.info?.client||d.nativeVersion,
          manual:Boolean(label),online:d.online,phase:d.phase||"",lastSeenAt:d.lastSeenAt};
      }),
    };
    return NextResponse.json(result,{headers});
  } catch {return empty(503);}
}

const field=z.string().trim().max(64).regex(/^[\p{L}\p{N} ._()+/-]*$/u);
const schema=z.object({key:z.string().regex(/^[a-f0-9]{16}$/),brand:field,model:field}).strict();
export async function PATCH(req:NextRequest) {
  if(!isSameOriginAdminWrite(req)) return empty(403);
  if(!await getAdminSession(req)) return empty(401);
  if(Number(req.headers.get("content-length"))>1024) return empty(413);
  const value=schema.safeParse(await req.json().catch(()=>null));
  if(!value.success) return empty(400);
  const {key,brand,model}=value.data;
  if(!(await readRoomDeviceStatuses(true)).some(d=>d.deviceKey===key)) return empty(404);
  await changeLabel(key,brand,model);
  return empty(204);
}

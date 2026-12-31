// Server-only read adapter. Isolated from the periodic PMS sync.
import {workstationReady,workstationRead} from "./desk-pms-link.ts";
import {randomUUID} from "node:crypto";
import {deskFields,type DeskAnswer} from "./desk-order.ts";

export const hotel="ainubo-taichung-jinxin";
type Settings={NUBO_DESK_ORDER_READ_URL?:string;NUBO_DESK_ORDER_READ_TOKEN?:string};
function config(env:Settings){
  const token=env.NUBO_DESK_ORDER_READ_TOKEN?.trim();
  const address=env.NUBO_DESK_ORDER_READ_URL?.trim();
  if(!address||!token||!/^[A-Za-z0-9._~-]{32,512}$/.test(token))return null;
  try{
    const url=new URL(address);
    if(url.origin!=="https://pms.ainubohub.com"||url.username||url.password||url.search||url.hash||
       !/^\/api\/(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_-]*-)?(?:reservation|source-order|order-lookup)\/?$/.test(url.pathname))return null;
    return {url:url.toString(),token};
  }catch{return null;}
}
function settings():Settings{
  return {NUBO_DESK_ORDER_READ_URL:process.env.NUBO_DESK_ORDER_READ_URL,
          NUBO_DESK_ORDER_READ_TOKEN:process.env.NUBO_DESK_ORDER_READ_TOKEN};
}
export function orderConfiguration(supplied?:Settings):"missing"|"incomplete"|"ready" {
  if(supplied===undefined&&workstationReady())return "ready";
  const env=supplied??settings();
  if(env.NUBO_DESK_ORDER_READ_URL===undefined&&env.NUBO_DESK_ORDER_READ_TOKEN===undefined)return "missing";
  return config(env)?"ready":"incomplete";
}
export function liveOrderConfigured(){return orderConfiguration()==="ready";}

const unverified=():DeskAnswer=>({outcome:"unavailable",via:"none"});
function validDate(day:unknown):day is string{
  return typeof day==="string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0,10)===day;
}
export function arrivalDate(now:number){
  return new Date(now+8*3600000).toISOString().slice(0,10);
}
function object(v:unknown):v is Record<string,unknown>{return !!v && typeof v==="object" && !Array.isArray(v);}
export function evaluateOrder(raw:unknown,id:string,sentAt:number,now:number):DeskAnswer{
  if(now<sentAt||now-sentAt>4000||!object(raw)||raw.propertyId!==hotel || raw.requestId!==id || raw.source!=="live" ||
     raw.matchedBy!=="sourceOrderNo+surname" || typeof raw.asOf!=="string" ||
     !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(raw.asOf) ||
     !validDate(raw.asOf.slice(0,10)) || !Number.isFinite(Date.parse(raw.asOf)) ||
     Date.parse(raw.asOf)<sentAt-5000||Date.parse(raw.asOf)>now+5000 ||
     typeof raw.matched!=="boolean" || typeof raw.matchCount!=="number" ||
     !Number.isSafeInteger(raw.matchCount)||raw.matchCount<0) return unverified();
  const review:DeskAnswer={via:"pms",outcome:"review",asOf:raw.asOf};
  if(!raw.matched || raw.matchCount!==1 || raw.ambiguous===true) return review;
  const row=raw.reservation;
  if(!object(row)||!validDate(row.checkIn)||!validDate(row.checkOut)||row.checkOut<=row.checkIn ||
      typeof row.status!=="string" || typeof row.stayStatus!=="string")return unverified();
  if(row.ambiguous===true||row.status!=="confirmed"||row.stayStatus!=="not_checked_in"||row.checkIn!==arrivalDate(now)) return review;
  return {via:"pms",outcome:"verified",asOf:raw.asOf};
}

// Consume at most 16 KiB even when upstream omits Content-Length.
async function boundedBody(res:Response){
  if(!res.body||Number(res.headers.get("content-length"))>16384)throw Error("size");
  const stream=res.body.getReader();
  const bytes=new Uint8Array(16384);
  let offset=0;
  try {
    while(true){
      const {done,value}=await stream.read();
      if(done)break;
      if(offset+value.length>bytes.byteLength)throw Error("size");
      bytes.set(value,offset); offset+=value.length;
    }
  }finally{void stream.cancel().catch(()=>{});}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,offset))) as unknown;
}

export async function liveOrderQuery(input:unknown,signal:AbortSignal,env:Settings|undefined=undefined,send:typeof fetch=fetch):Promise<DeskAnswer>{
  const fields=deskFields(input);
  if(!fields)return {outcome:"invalid",via:"none"};
  if(env===undefined&&workstationReady()&&!signal.aborted){
    const requestId=randomUUID(),sentAt=Date.now();
    try{
      const data=await workstationRead({propertyId:hotel,requestId,...fields},signal);
      if(signal.aborted||!workstationReady())return unverified();
      return evaluateOrder(data,requestId,sentAt,Date.now());
    }catch{return unverified();}
  }
  const endpoint=config(env??settings());
  if(!endpoint||signal.aborted)return unverified();
  const requestId=randomUUID();
  const sentAt=Date.now();
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(4000)]);
  try{
    const reply=await send(endpoint.url,{method:"POST",cache:"no-store",redirect:"error",credentials:"omit",
      headers:{Authorization:"Bearer "+endpoint.token,"Content-Type":"application/json",Accept:"application/json","Cache-Control":"no-store"},
      body:JSON.stringify({propertyId:hotel,requestId,...fields}),signal:deadline});
    if(reply.status!==200 || !/^application\/json\b/i.test(reply.headers.get("content-type")||"")){
      void reply.body?.cancel().catch(()=>{});
      return reply.status===429?{outcome:"limited",via:"none"}:unverified();
    }
    const data=await boundedBody(reply);
    if(deadline.aborted||Date.now()-sentAt>4000)return unverified();
    return evaluateOrder(data,requestId,sentAt,Date.now());
  }catch{return unverified();}
}
export function orderBudget(){
  const times:number[]=[];
  return (now:number)=>{
    while(times.length && times[0]<=now-60000)times.shift();
    if(times.length>=10)return false;
    times.push(now);
    return true;
  };
}

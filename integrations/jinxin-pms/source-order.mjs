// This module belongs on a PMS test service. It has no access to browser sessions.
// Bind readCurrent to a new, read-only query on every call. No reservation cache.
import {timingSafeEqual} from "node:crypto";
const hotel="ainubo-taichung-jinxin";
const reply=(status,body={available:false})=>Response.json(body,{status,headers:{
  "Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff"
}});
const sourceKeys=["sourceOrderNo","通路單號","來源單號"];
const sourcePattern=/^[a-zA-Z0-9][a-zA-Z0-9._/-]{2,62}[a-zA-Z0-9]$/;
const namePattern=/^[\p{L}][\p{L}\p{M}]*(?:[ '’·・-][\p{L}][\p{L}\p{M}]*)*$/u;
const statusSet=new Set(["confirmed","no_show","cancelled"]);
const staySet=new Set(["not_checked_in","checked_in","checked_out","cancelled","no_show"]);
function sourceValue(row) {
  const values=sourceKeys.map(k=>row[k]).filter(v=>v!==undefined&&v!==null&&v!=="");
  if(!values.length||values.some(v=>typeof v!=="string"||!sourcePattern.test(v.trim())))return null;
  const unique=new Set(values.map(v=>v.trim()));
  return unique.size===1?[...unique][0]:null;
}
function familyName(text) {
  if(typeof text!=="string"||/[\p{Cc}\p{Cf}]/u.test(text))return null;
  const norm=text.trim().normalize("NFC");
  return norm.length<=60&&namePattern.test(norm)?norm.toLowerCase():null;
}
function day(s){
  return typeof s==="string"&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&
    new Date(s).toISOString().slice(0,10)===s;
}
function validate(request) {
  return request && typeof request==="object"&&!Array.isArray(request)&&Object.keys(request).length===4&&
    request.propertyId===hotel&&typeof request.requestId==="string"&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(request.requestId)&&
    typeof request.sourceOrderNo==="string"&&sourcePattern.test(request.sourceOrderNo)&&!!familyName(request.surname);
}
async function payload(req) {
  if(!req.body||Number(req.headers.get("content-length"))>1024) throw Error("size");
  const bytes=new Uint8Array(1024), reader=req.body.getReader(); let n=0;
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      if(n+value.length>1024)throw Error("size");
      bytes.set(value,n);n+=value.length;
    }
  } finally {void reader.cancel().catch(()=>{});}
  return JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(bytes.subarray(0,n)));
}
// readCurrent returns all candidates for one exact property + channel reference,
// bounded to 2 BEFORE any status/name filtering. Never use the PMS internal ID.
// The name stays at the PMS. An ambiguous source number always needs human review.
export function createSourceOrderReader({readCurrent,token,now=Date.now}){
  if(typeof readCurrent!=="function"||typeof token!=="string"||!/^[A-Za-z0-9._~-]{32,512}$/.test(token))
    throw Error("A dedicated secret and a current order reader are required");
  const expected=Buffer.from("Bearer "+token);
  const times=[];
  return async function handle(req){
    if(req.method!=="POST"||req.headers.has("origin")||new URL(req.url).search)return reply(403);
    const supplied=Buffer.from(req.headers.get("authorization")||"");
    if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))return reply(401);
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get("content-type")||""))return reply(415);
    const start=now();
    while(times.length&&times[0]<=start-60000)times.shift();
    if(times.length>=20)return reply(429);
    times.push(start);
    let input;
    try{input=await payload(req);}catch{return reply(400);}
    if(!validate(input))return reply(400);
    const {sourceOrderNo,requestId,surname}=input;
    const signal=AbortSignal.any([req.signal,AbortSignal.timeout(2800)]);
    if(signal.aborted)return reply(503);
    try{
      const deadline=new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(Error("aborted")),{once:true}));
      const rows=await Promise.race([readCurrent({propertyId:hotel,sourceOrderNo,limit:2,signal}),deadline]);
      if(signal.aborted||now()-start>2800||!Array.isArray(rows)||rows.length>2||
        rows.some(r=>!r||r.propertyId!==hotel||sourceValue(r)!==sourceOrderNo))return reply(503);
      const result={propertyId:hotel,requestId,source:"live",matchedBy:"sourceOrderNo+surname",asOf:new Date(now()).toISOString()};
      const mismatch=()=>reply(200,{...result,matched:false,matchCount:0});
      if(rows.length!==1||rows[0].ambiguous===true||familyName(rows[0].surname)!==familyName(surname))return mismatch();
      const {status,stayStatus,checkIn,checkOut}=rows[0];
      if(!statusSet.has(status)||!staySet.has(stayStatus)||!day(checkIn)||!day(checkOut)||checkIn>=checkOut)return reply(503);
      if(status!=="confirmed"||stayStatus!=="not_checked_in"||checkIn!==new Date(now()+28800000).toISOString().slice(0,10))return mismatch();
      return reply(200,{...result,matched:true,matchCount:1,reservation:{status,stayStatus,checkIn,checkOut}});
    }catch{return reply(503);}
  };
}
// Optional binding for a PMS that provides an authorized read-only view.
// The view name and aliases below are the adapter contract, not assumed physical PMS fields.
export function readFromView(connection){
  const query=connection.prepare(`SELECT property_id AS propertyId, source_order_no AS sourceOrderNo,
    surname, status, stay_status AS stayStatus, check_in AS checkIn, check_out AS checkOut
    FROM nubo_jinxin_voice_orders
    WHERE property_id = ? AND source_order_no = ? LIMIT 2`);
  return ({propertyId,sourceOrderNo,signal})=>{
    signal.throwIfAborted();
    return query.all(propertyId,sourceOrderNo);
  };
}

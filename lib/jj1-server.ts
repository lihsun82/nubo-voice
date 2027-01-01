import {randomUUID} from "node:crypto";
import {flowKey,secret,configured} from "./jj1-access.ts";
import {trialRoundTrip} from "./desk-order-probe.ts";
import {arrivalDate} from "./desk-order-live.ts";
import {JINXIN_ROOM_RATES} from "./nubo-jinxin-reference.ts";
import {stayReference} from "./nubo-booking-handoff.ts";
import {actionList} from "./jj1-sci.ts";
type Fields=Record<string,unknown>;
const object=(v:unknown):v is Fields=>!!v&&typeof v==="object"&&!Array.isArray(v);
const isUUID=(x:unknown):x is string=>typeof x==="string"&&/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(x);
export async function quoteOrder(input:unknown,signal:AbortSignal,now=Date.now()){
 if(!object(input))return null;
 const booked=input.kind==="booked";
 if(booked){
  if(Object.keys(input).sort().join()!=="fixture,kind"||typeof input.fixture!=="string")return null;
  const answer=await trialRoundTrip(input.fixture,signal);
  if(answer.via!=="practice"||answer.outcome!=="verified"||input.fixture!=="valid"||signal.aborted)return null;
 }else if(input.kind!=="new"||input.arrival!=="today"||
  Object.keys(input).some(k=>!["kind","arrival","guests","nights","roomCode"].includes(k)))return null;
 const guests=booked?2:input.guests,nights=booked?1:input.nights;
 if(typeof guests!=="number"||!Number.isInteger(guests)||guests<1||guests>4||
    typeof nights!=="number"||!Number.isInteger(nights)||nights<1||nights>7)return null;
 const code=booked?"CD":input.roomCode??(guests===1?"PS":guests===2?"CD":"NF");
 const room=JINXIN_ROOM_RATES.find(r=>r.code===code);
 if(!room||guests>(code==="PS"?1:code==="NF"||code==="NV"?4:2))return null;
 const checkIn=arrivalDate(now),checkOut=arrivalDate(now+nights*86400000);
 const total=(stayReference(room.code,room.name,checkIn,checkOut)??0)*100;
 if(!total||signal.aborted)return null;
 return {kind:booked?"booked":"new",roomType:room.name,checkIn,checkOut,guests,nights,total,paid:booked?total:0};
}
export async function sci(payload:Fields,signal:AbortSignal,send:typeof fetch=fetch){
 if(!configured())throw Error("test mode");
 const response=await send("http://jj1-sci-t3.railway.internal:8080/jj1",{
  method:"POST",cache:"no-store",redirect:"error",credentials:"omit",
  headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret()},
  body:JSON.stringify(payload),signal:AbortSignal.any([signal,AbortSignal.timeout(5500)])});
 if(!response.ok)return {status:[409,410,429].includes(response.status)?response.status:503,body:{error:"step"}};
 const v=await response.json();
 if(!object(v)||v.sandbox!=="SCI-JJ1-T3"||typeof v.step!=="string")throw Error("wrong environment");
 return {status:200,body:v};
}
export async function exchange(input:Fields,owner:string,signal:AbortSignal,send:typeof fetch=fetch){
 const fail=(status:number)=>({status,body:{error:"review"}});
 let flow:string,result:Awaited<ReturnType<typeof sci>>;
 if(input.op==="quote"&&Object.keys(input).sort().join()==="intent,op"){
  const order=await quoteOrder(input.intent,signal);
  if(!order)return fail(422);
  flow=randomUUID();
  result=await sci({key:flowKey(owner,flow),op:"quote",order},signal,send);
 }else{
  if(!isUUID(input.flow)||typeof input.op!=="string"||!actionList.includes(input.op)||
     Object.keys(input).sort().join()!=="flow,op,revision"||!Number.isSafeInteger(input.revision))return fail(400);
  flow=input.flow;
  result=await sci({key:flowKey(owner,flow),op:input.op,revision:input.revision},signal,send);
 }
 return {status:result.status,body:{...result.body,flow}};
}

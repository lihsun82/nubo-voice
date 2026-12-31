// Single-process JJ1 sandbox only. No URL or command can be supplied by a caller.
// One pending read, one polling PMS workstation, no persisted work or results.
import {createHash,createPublicKey,publicEncrypt,randomUUID,verify,type KeyObject} from "node:crypto";
import {origin,pairExpiry,sandbox} from "./desk-live-pass.ts";
import type {DeskFields} from "./desk-order.ts";

const propertyId="ainubo-taichung-jinxin";
const route="/api/desk-live/pms-link";
const now=()=>Date.now();
type Read=DeskFields & {propertyId:string;requestId:string};
type Slot={query:Read;sentAt:number;claimed:boolean;finish:(data:unknown)=>void};
type Link={
  validUntil:number;device:string;nonces:Map<string,number>;wake?:(send:boolean)=>void;slot?:Slot;
  probe?:{id:string;sentAt:number};
};
// Independent Next route bundles share this object in the sole testing replica.
const root=globalThis as typeof globalThis & {jj1PmsT2?:Link};
const link=root.jj1PmsT2??(root.jj1PmsT2={validUntil:0,device:"",nonces:new Map()} as Link);

function activeDevice(){
  if(!sandbox()||now()>=pairExpiry||process.env.NUBO_DESK_ORDER_READ_URL!==undefined||
     process.env.NUBO_DESK_ORDER_READ_TOKEN!==undefined)return "";
  const id=process.env.NUBO_JJ1_T2_PC_ID??"";
  if(!/^[0-9a-f]{32}$/.test(id)||!/^[A-Za-z0-9_-]{43}$/.test(process.env.NUBO_JJ1_T2_PC_READER??""))return "";
  return id;
}
export function workstationReady(){
  return link.validUntil>now()&&!!link.device&&link.device===activeDevice();
}
function stop(){
  link.validUntil=0;link.device="";link.probe=undefined;
  link.wake?.(false);link.slot?.finish(null);
}
export function workstationRead(query:Read,signal:AbortSignal):Promise<unknown>{
  if(!workstationReady()||signal.aborted||link.slot||query.propertyId!==propertyId)return Promise.resolve(null);
  return new Promise(resolve=>{
    const abort=()=>finish(null);
    const timer=setTimeout(abort,4000);
    function finish(data:unknown){
      clearTimeout(timer);signal.removeEventListener("abort",abort);
      if(link.slot?.finish===finish)link.slot=undefined;
      resolve(data);
    }
    link.slot={query,sentAt:now(),claimed:false,finish};
    signal.addEventListener("abort",abort,{once:true});
    link.wake?.(true);
  });
}
function reply(status:number,data:object={ok:false}){
  return Response.json(data,{status,headers:{"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff"}});
}
function publicKey(bytes:string){
  return createPublicKey({key:Buffer.from(bytes,"base64url"),format:"der",type:"spki"});
}
async function authorize(req:Request,id:string){
  const h=req.headers;
  if(!id||req.method!=="POST"||new URL(req.url).pathname!==route||new URL(req.url).search||
    h.get("host")!==new URL(origin).host||h.has("origin")||h.has("cookie")||h.has("authorization")||
    h.has("x-nubo-voice-room")||h.get("content-type")!=="application/json")return null;
  const time=h.get("x-jj1-time")??"",nonce=h.get("x-jj1-nonce")??"";
  const sender=h.get("x-jj1-signing")??"",recipient=h.get("x-jj1-recipient")??"";
  const signature=h.get("x-jj1-proof")??"";
  const length=Number(h.get("content-length"));
  if(!Number.isSafeInteger(length)||length<1||length>2048||!/^\d{13}$/.test(time)||Math.abs(now()-Number(time))>30000||
    !/^[\w-]{22}$/.test(nonce)||!/^[\w-]{59}$/.test(sender)||!/^[\w-]{500,650}$/.test(recipient)||
    !/^[\w-]{86}$/.test(signature))return null;
  if(createHash("sha256").update("JJ1-T2\n"+sender+"\n"+recipient).digest("hex").slice(0,32)!==id)return null;
  const body=await req.text();
  if(Buffer.byteLength(body)!==length||Math.abs(now()-Number(time))>30000)return null;
  const signer=publicKey(sender),receiver=publicKey(recipient);
  if(signer.asymmetricKeyType!=="ed25519"||receiver.asymmetricKeyType!=="rsa"||
    receiver.asymmetricKeyDetails?.modulusLength!==3072)return null;
  const bytes=Buffer.from("JJ1-T2\n"+time+"\n"+nonce+"\n"+body);
  if(!verify(null,bytes,signer,Buffer.from(signature,"base64url")))return null;
  for(const [key,expiry] of link.nonces)if(expiry<now())link.nonces.delete(key);
  if(link.nonces.has(nonce)||link.nonces.size>=150||activeDevice()!==id)return null;
  link.nonces.set(nonce,Number(time)+30000);
  return {receiver,message:JSON.parse(body) as Record<string,unknown>};
}
function deliver(query:Read,receiver:KeyObject){
  // Only the approved workstation can unwrap this test-only authorization.
  const sealed=publicEncrypt({key:receiver,oaepHash:"sha256"},
    Buffer.from(process.env.NUBO_JJ1_T2_PC_READER!)).toString("base64url");
  return reply(200,{query,sealed});
}
async function take(receiver:KeyObject,signal:AbortSignal){
  if(link.wake||link.slot?.claimed)return reply(409);
  link.validUntil=now()+15000;
  if(!link.slot&&!signal.aborted)await new Promise<void>(resolve=>{
    const abort=()=>wake(false);
    const timer=setTimeout(abort,8000);
    function wake(_send:boolean){
      clearTimeout(timer);signal.removeEventListener("abort",abort);
      if(link.wake===wake)link.wake=undefined;
      resolve();
    }
    link.wake=wake;signal.addEventListener("abort",abort,{once:true});
  });
  if(!workstationReady()||signal.aborted)return reply(409);
  const slot=link.slot;
  if(!slot||slot.claimed||now()-slot.sentAt>=4000)return reply(200,{idle:true});
  slot.claimed=true;
  return deliver(slot.query,receiver);
}
function currentProbe(raw:unknown,probe:{id:string;sentAt:number}){
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return false;
  const r=raw as Record<string,unknown>;
  const stamp=typeof r.asOf==="string"?Date.parse(r.asOf):NaN;
  return Object.keys(r).length===7&&r.requestId===probe.id&&r.propertyId===propertyId&&r.source==="live"&&
    r.matchedBy==="sourceOrderNo+surname"&&r.matched===false&&r.matchCount===0&&
    now()-probe.sentAt<=4000&&stamp>=probe.sentAt-5000&&stamp<=now()+5000;
}
export async function workstationPost(req:Request){
  try{
    const id=activeDevice(),auth=await authorize(req,id);
    if(!auth||req.signal.aborted)return reply(403);
    const {receiver,message:m}=auth;
    const count=Object.keys(m).length;
    if(count===1&&m.op==="stop"){stop();return reply(200,{ok:true});}
    if(count===1&&m.op==="begin"){
      if(link.probe&&now()-link.probe.sentAt<4000)return reply(429);
      stop();
      const requestId=randomUUID();
      link.probe={id:requestId,sentAt:now()};
      return deliver({propertyId,requestId,sourceOrderNo:"JJ1-"+randomUUID(),surname:"測試"},receiver);
    }
    if(count===3&&m.op==="finish"&&Object.hasOwn(m,"data")&&m.requestId===link.probe?.id&&link.probe){
      const probe=link.probe;link.probe=undefined;
      if(!currentProbe(m.data,probe))return reply(422);
      link.device=id;link.validUntil=now()+15000;
      return reply(200,{ready:true});
    }
    if(!workstationReady())return reply(409);
    if(count===1&&m.op==="next")return await take(receiver,req.signal);
    const slot=link.slot;
    if(count===3&&m.op==="finish"&&Object.hasOwn(m,"data")&&slot?.claimed&&m.requestId===slot.query.requestId){
      slot.finish(m.data);
      if(!m.data){stop();return reply(422);}
      return reply(200,{ok:true});
    }
    return reply(409);
  }catch{return reply(403);}
}

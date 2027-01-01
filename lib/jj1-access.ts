import {createHash,createHmac,randomBytes,timingSafeEqual} from "node:crypto";
import type {NextRequest} from "next/server";
import {origin,sandbox} from "./desk-live-pass.ts";

export const stopAt=Date.parse("2027-01-10T00:00:00+08:00");
const qaStop=Date.parse("2027-01-03T00:00:00+08:00");
export const jj1Cookie="__Host-jj1-sci-t3";
export const secret=()=>process.env.JJ1_SCI_TEST_KEY?.trim()??"";
export const configured=()=>sandbox()&&Date.now()<stopAt&&/^[\w-]{48}$/.test(secret());
function proof(value:string){return createHmac("sha256",secret()).update(value).digest("hex")}
export function issueDemo(code:unknown){
 if(!configured()||typeof code!=="string"||!/^[\w-]{32}$/.test(code))return null;
 const hash=createHash("sha256").update(code).digest("hex");
 const mode=hash===process.env.JJ1_SCI_INVITE_SHA256?"voice":
  Date.now()<qaStop&&hash===process.env.JJ1_SCI_QA_SHA256?"ui":null;
 if(!mode)return null;
 const expiresAt=Math.min(mode==="ui"?qaStop:stopAt,Date.now()+8*3600000);
 const payload=[mode,expiresAt,randomBytes(16).toString("hex")].join(".");
 return {value:payload+"."+proof("sid:"+payload),expiresAt,voice:mode==="voice"};
}
export function jj1Pass(req:NextRequest){
 if(!configured()||req.headers.has("x-nubo-voice-room")||req.headers.get("sec-fetch-site")==="cross-site"||
   (req.method!=="GET"&&req.headers.get("origin")!==origin))return null;
 const raw=req.cookies.get(jj1Cookie)?.value??"";
 if(!/^(voice|ui)\.\d{13}\.[0-9a-f]{32}\.[0-9a-f]{64}$/.test(raw))return null;
 const [scope,expiry,id,tag]=raw.split(".");
 if(Number(expiry)<=Date.now()||!timingSafeEqual(Buffer.from(tag,"hex"),Buffer.from(proof("sid:"+raw.slice(0,-65)),"hex")))return null;
 return {id:"jj1-"+id,expiresAt:Number(expiry),room:null,voice:scope==="voice"};
}
export function flowKey(id:string,flow:string){return proof("flow:"+id+":"+flow)}

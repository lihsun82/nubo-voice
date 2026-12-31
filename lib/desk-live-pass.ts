import {createHash} from "node:crypto";
import type {NextRequest} from "next/server";
export const passName="__Host-nubo-desk-trial";
export const expires=Date.parse("2026-12-28T00:00:00+08:00");
export const origin="https://nubo-jinxin-voice-test-testing.up.railway.app";
export function sandbox(){
  return process.env.RAILWAY_SERVICE_ID==="a4c92987-dcf5-4bf8-9bf7-4fd26e90f768" &&
    process.env.RAILWAY_ENVIRONMENT_ID==="270ec68e-c228-4998-b520-9afc1bfea2ed";
}
function trialInvite(value:string) {
  const dig=createHash("sha256").update(value).digest("hex");
  return dig===process.env.NUBO_DESK_ORDER_INVITE_SHA256?.trim()||
    dig===process.env.NUBO_JINXIN_T2_INVITE_SHA256?.trim();
}
export const pairExpiry=Date.parse("2027-01-04T00:00:00+08:00");
export function valid(value:unknown):value is string{
  return sandbox() && typeof value==="string" && value.length===32 &&
    ((Date.now()<expires && createHash("sha256").update(value).digest("hex")==="4f1ad2d89117a8e5c20c8e7c90daaf54d9b1fb10922a2254f9626751650c0f49") ||
    (Date.now()<pairExpiry && trialInvite(value)));
}
export function expiryFor(value:string){return trialInvite(value)?pairExpiry:expires;}
export function isT2Desk(req:NextRequest){
  const cookie=req.cookies.get(passName)?.value;
  return valid(cookie)&&createHash("sha256").update(cookie).digest("hex")===process.env.NUBO_JINXIN_T2_INVITE_SHA256?.trim();
}
export function trialPass(req:NextRequest){
  const cookie=req.cookies.get(passName)?.value;
  if(!valid(cookie))return null;
  if(req.method!=="GET" && req.headers.get("origin")!==origin)return null;
  return {id:"desk-live-20261224",room:null,expiresAt:expiryFor(cookie)};
}
// Bound the spend of a shared trial link independently of the room and admin paths.
const calls:number[]=[];
export function allowTrialCall(){
  const now=Date.now();
  while(calls.length && calls[0]<=now-3600000)calls.shift();
  if(calls.length>=24 || calls.some(t=>now-t<1500))return false;
  calls.push(now);
  return true;
}

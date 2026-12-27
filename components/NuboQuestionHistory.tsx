"use client";
import { startStaffSession, trackStaffTurn } from "@/lib/nubo-staff-client";

import {classifyQuestion,type Measure} from "@/lib/nubo-usage";

// Only category codes and random receipts live in this short, bounded queue.
// Retry with the same receipt and only under the original device binding.
type Entry={pilot?:"voice"|"button";trigger?:"face"|"button"|"voice";body:string;key:string;until:number;tries:number;busy:boolean;timer?:number};
const queue=new Set<Entry>();
let binding="";
function forget(e:Entry){
  queue.delete(e);
  window.clearTimeout(e.timer);
}
async function send(e:Entry){
  if(e.busy||!queue.has(e))return;
  if(Date.now()>=e.until || e.key!==binding){forget(e);return;}
  e.busy=true;
  window.clearTimeout(e.timer);
  let code=0;
  try {
    const res=await fetch("/api/voice-usage",{
      method:"POST",headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1",...(e.key?{"X-Nubo-Stats":e.key}:{}),
        ...(e.pilot?{"X-Nubo-201-Connected":e.pilot}:{}),
        ...(e.trigger?{"X-Nubo-Call-Trigger":e.trigger}:{})},
      credentials:"same-origin",cache:"no-store",keepalive:true,redirect:"error",
      body:e.body,signal:AbortSignal.timeout?.(5000),
    });
    code=res.status;
  }catch{}
  e.busy=false;
  if(!queue.has(e))return;
  if(!e.key || e.tries>=8 || (code>0&&code<500&&code!==408&&code!==429)){forget(e);return;}
  const backoff=Math.min(30000,1000*2**e.tries++)*(0.8+Math.random()*.4);
  e.timer=window.setTimeout(()=>void send(e),Math.min(e.until-Date.now(),code===429?30000:backoff));
}
if(typeof window!=="undefined"){
  window.addEventListener("nubo-usage-binding",evt=>{
    const key=(evt as CustomEvent).detail;
    if(typeof key!=="string"||!/^[0-9a-f]{16}$/.test(key)||key===binding)return;
    for(const e of queue)forget(e);
    binding=key;
  });
  window.addEventListener("online",()=>{for(const e of queue)void send(e);});
}
function report(metric:Measure,pilot?:Entry["pilot"],trigger?:Entry["trigger"]) {
  if(typeof window==="undefined" || !globalThis.crypto?.getRandomValues) return;
  const event=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
  if(queue.size>=64)forget(queue.values().next().value!);
  const e={pilot,trigger,body:JSON.stringify({event,metric}),key:binding,until:Date.now()+150000,tries:0,busy:false};
  queue.add(e);
  void send(e);
}
let awaitingSpeech=false;
let last="",lastAt=0;
let partial="";
let timer:number|undefined;
export function recordDeskSuppression(){ report("deskBlocked"); }
export function recordDeskQuiet(){ report("deskQuiet"); }
export function recordNuboConnection(pilot?:Entry["pilot"],trigger?:Entry["trigger"],desk=false) {
  startStaffSession(desk);
  window.clearTimeout(timer);partial="";
  last="";lastAt=0;awaitingSpeech=true;
  report("call",pilot,trigger);
}
export function recordNuboQuestion(input:string) {
  trackStaffTurn(input,false);
  const normalized=input.slice(0,1600).normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu,"");
  if(normalized && awaitingSpeech){awaitingSpeech=false;report("heard");}
  const metric=classifyQuestion(input);
  if(!metric || (last===normalized && Date.now()-lastAt<8000)) return;
  last=normalized;lastAt=Date.now();
  window.clearTimeout(expire);
  expire=window.setTimeout(()=>{last="";},8000);
  report(metric);
}
let expire:number|undefined;
// Gemini sends partials and revisions, unlike finalized Live and Realtime turns.
export function recordNuboPartial(input:string) {
  const value=input.trim();
  if(!value) return;
  if(value.startsWith(partial)) partial=value;
  else if(!partial.endsWith(value)) partial=(partial+" "+value).slice(-1600);
  window.clearTimeout(timer);
  trackStaffTurn(partial);
  timer=window.setTimeout(flushNuboPartial,1100);
}
export function flushNuboPartial(){
  if(!partial) return;
  const text=partial;partial="";
  window.clearTimeout(timer);
  recordNuboQuestion(text);
}

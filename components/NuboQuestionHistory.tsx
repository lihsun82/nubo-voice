"use client";

import {classifyQuestion,type Measure} from "@/lib/nubo-usage";

// No question text, device ID or room number is sent. Retry only transient failures
// with the same ID. Never queue an old guest's request on a re-paired device.
function report(metric:Measure) {
  if(typeof window==="undefined" || !globalThis.crypto?.getRandomValues) return;
  const event=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
  const post=()=>fetch("/api/voice-usage",{
    method:"POST",headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1"},
    credentials:"same-origin",cache:"no-store",keepalive:true,redirect:"error",
    body:JSON.stringify({event,metric}),signal:AbortSignal.timeout(5000),
  });
  void (async()=>{
    const res=await post().catch(()=>null);
    if(res && res.status<500) return;
    await new Promise(resolve=>setTimeout(resolve,850));
    if(!document.hidden) await post();
  })().catch(()=>{});
}
let last="",lastAt=0;
let partial="";
let timer:number|undefined;
export function recordNuboConnection() {
  last="";lastAt=0;
  report("call");
}
export function recordNuboQuestion(input:string) {
  const normalized=input.slice(0,1600).normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu,"");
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
  timer=window.setTimeout(flushNuboPartial,1100);
}
export function flushNuboPartial(){
  if(!partial) return;
  const text=partial;partial="";
  window.clearTimeout(timer);
  recordNuboQuestion(text);
}

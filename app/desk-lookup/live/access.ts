import {createHash} from "node:crypto";
import {trialSite} from "../../desk-talk/guard";

export const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
export const empty=(status:number)=>new Response(null,{status,headers});

// The original silent preview never grants microphone sessions or inventory.
export function hasLiveTicket(token:string) {
  return /^[0-9a-f]{48}$/.test(token) && createHash("sha256").update(token).digest("hex") ===
    "b16ede198cdebb49b8872efe31e9c29ac8154a5c4e47f54b1610ea35992b8aac";
}

export function allow(req:Request,maxBytes:number){
  return trialSite() && req.method==="POST" &&
    req.headers.get("origin")==="https://nubo-jinxin-voice-test-testing.up.railway.app" &&
    req.headers.get("sec-fetch-site")==="same-origin" && req.headers.get("x-nubo-web-app")==="1" &&
    hasLiveTicket(req.headers.get("x-nubo-desk-trial")||"") &&
    /^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers.get("content-type")||"") &&
    Number(req.headers.get("content-length")) <= maxBytes;
}

export function budget(limit:number,span:number,gap:number) {
  const times:number[]=[];
  return (now=Date.now())=>{
    while(times.length && times[0]<=now-span) times.shift();
    if(times.length>=limit || now-(times.at(-1)??-Infinity)<gap) return false;
    times.push(now);
    return true;
  };
}

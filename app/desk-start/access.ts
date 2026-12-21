import {createHash} from "node:crypto";
import {trialSite} from "../desk-talk/guard";

export const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
export const empty=(status:number)=>new Response(null,{status,headers});
export function authorized(req:Request) {
  const token=req.headers.get("x-nubo-desk-trial")||"";
  return trialSite() && req.headers.get("origin")==="https://nubo-jinxin-voice-test-testing.up.railway.app" &&
    req.headers.get("sec-fetch-site")==="same-origin" && req.headers.get("x-nubo-web-app")==="1" &&
    /^[a-f0-9]{48}$/.test(token) &&
    createHash("sha256").update(token).digest("hex")==="d8ea1600202c28ec4f3e0566f38d92e9bb6d4bd76233a807456cc939dc2cd0aa";
}

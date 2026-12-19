import { createHash } from "node:crypto";

// The private trial is short-lived and has no hotel account, cookie,
// reservation, light, alert or front-desk pairing privileges.
export function trialSite(){
  return process.env.RAILWAY_ENVIRONMENT_ID==="270ec68e-c228-4998-b520-9afc1bfea2ed"
    && process.env.RAILWAY_SERVICE_ID==="a4c92987-dcf5-4bf8-9bf7-4fd26e90f768"
    && Date.now()<Date.parse("2026-12-27T00:00:00+08:00");
}
export function allowed(req:Request){
  if(!trialSite() || req.headers.get("origin")!=="https://nubo-jinxin-voice-test-testing.up.railway.app" ||
    req.headers.get("sec-fetch-site")!=="same-origin") return false;
  const ticket=req.headers.get("x-nubo-desk-trial")||"";
  return /^[a-f0-9]{48}$/.test(ticket) && createHash("sha256").update(ticket).digest("hex")==="8745d07a793bc9e1ca46bbdcbdcf2c749990d66ccc51120c6cce6880dbc54b9c";
}

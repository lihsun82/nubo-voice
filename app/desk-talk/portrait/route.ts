import { randomBytes } from "node:crypto";
import { allowed } from "../guard";
import { unseal, addDeskGaze } from "@/lib/nubo-desk-r2";

export const runtime = "nodejs";
const headers = {
  "Cache-Control":"no-store, private",
  "Referrer-Policy":"no-referrer",
  "Cross-Origin-Resource-Policy":"same-origin",
  "X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"SAMEORIGIN",
  "Permissions-Policy":"microphone=(), camera=(), geolocation=()",
};
export async function POST(req:Request) {
  if(!allowed(req)) return new Response(null,{status:403,headers});
  try {
    const r2=addDeskGaze(await unseal());
    if (!r2) throw new Error("V5 version");
    // Software GL competes with mouth tracking and audio on slow devices.
    // Keep R2 on GPU, use its existing canvas renderer on software-only GL.
    const program=r2.code.replace("async function loadRenderer(){",`async function loadRenderer(){
      const probe=document.createElement("canvas").getContext("webgl",{failIfMajorPerformanceCaveat:true});
      if(!probe)throw Error("software graphics");
      const info=probe.getExtension("WEBGL_debug_renderer_info");
      const cpu=info && /swiftshader|llvmpipe|software rasterizer/i.test(probe.getParameter(info.UNMASKED_RENDERER_WEBGL)||"");
      probe.getExtension("WEBGL_lose_context")?.loseContext();
      if(cpu)throw Error("software graphics");
    `);
    const nonce=randomBytes(18).toString("base64");
    const policy="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'";
    const body=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>NUBO V5 R2</title>
      <style nonce="${nonce}">html,body,canvas{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;display:block}</style>
      <canvas id="avatar" width="600" height="600"></canvas>
      <script nonce="${nonce}">${program}\n${r2.renderer}</script></html>`;
    return new Response(body,{headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":policy+"; frame-ancestors 'self'"}});
  } catch {
    return new Response(null,{status:503,headers});
  }
}

import { createHash, randomBytes } from "node:crypto";
import { onTrialService } from "../guard";
import { unseal, addDeskGaze } from "@/lib/nubo-desk-r2";

export const runtime = "nodejs";
const digest = "30a4ea57a126bd17dea6fe59fe8dc78425f69485efb37fddfd47bbb1ecc791bf";
const headers = {
  "Cache-Control":"no-store, private",
  "Referrer-Policy":"no-referrer",
  "Cross-Origin-Resource-Policy":"same-origin",
  "X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"SAMEORIGIN",
  "Permissions-Policy":"microphone=(), camera=(), geolocation=()",
};
export async function POST(req:Request) {
  if (!onTrialService()) return new Response(null,{status:404,headers});
  if (req.headers.get("origin")!=="https://nubo-jinxin-voice-test-testing.up.railway.app" ||
      req.headers.get("sec-fetch-site")!=="same-origin") return new Response(null,{status:403,headers});
  const ticket=req.headers.get("x-nubo-trial") ?? "";
  if (!/^[a-f0-9]{48}$/.test(ticket) || createHash("sha256").update(ticket).digest("hex")!==digest)
    return new Response(null,{status:403,headers});
  try {
    const r2=addDeskGaze(await unseal());
    if (!r2) throw new Error("V5 version");
    const nonce=randomBytes(18).toString("base64");
    const policy="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'";
    const body=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>NUBO V5 R2</title>
      <style nonce="${nonce}">html,body,canvas{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;display:block}</style>
      <canvas id="avatar" width="600" height="600"></canvas>
      <script nonce="${nonce}">${r2.code}\n${r2.renderer}</script></html>`;
    return new Response(body,{headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":policy+"; frame-ancestors 'self'"}});
  } catch {
    return new Response(null,{status:503,headers});
  }
}

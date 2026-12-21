import {createHash} from "node:crypto";

// One approved, silent animation. The browser never makes a third-party
// request, and no credentials, guest data or transcript leave this service.
const headers = {
  "Content-Type":"image/gif","Cache-Control":"private, no-store",
  "X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin",
};
let cached:Promise<Uint8Array<ArrayBuffer>> | undefined;
async function readClip() {
  const target = new URL(process.env.NUBO_TRIAL_LOOKUP_GIF || "");
  if (target.origin !== "https://d8j0ntlcm91z4.cloudfront.net" ||
      target.username || target.password || !target.pathname.endsWith(".gif")) throw Error();
  const response = await fetch(target,{cache:"no-store",credentials:"omit",redirect:"error",
    signal:AbortSignal.timeout(9000)});
  if (!response.ok || Number(response.headers.get("content-length")) > 2500000) throw Error();
  const clip = new Uint8Array(await response.arrayBuffer());
  if(clip.length > 2500000 || createHash("sha256").update(clip).digest("hex") !==
    "0e0d8cc85b8179e63e45a22a516346e2461adb6ef76714cf3179b2177d8951f5") throw Error();
  return clip;
}
export async function lookupClip() {
  try {
    cached ??= readClip().catch(e=>{cached=undefined;throw e;});
    return new Response(await cached,{headers});
  } catch {
    return new Response(null,{status:503,headers:{"Cache-Control":"private, no-store"}});
  }
}

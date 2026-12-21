import {hasLiveTicket} from "../live/access";
import {createHash} from "node:crypto";
import {trialSite} from "../../desk-talk/guard";
import {trialPortrait} from "@/lib/nubo-trial-portrait";
import {lookupClip} from "@/lib/nubo-lookup-asset";

export const runtime = "nodejs";
// This limited, expiring link grants only the visual preview; no microphone,
// desk credentials, PMS, admin settings or ability to make a live call.
export async function POST(request:Request) {
  const code = request.headers.get("x-nubo-desk-trial") || "";
  if (!trialSite() || request.headers.get("origin") !== "https://nubo-jinxin-voice-test-testing.up.railway.app" ||
    request.headers.get("sec-fetch-site") !== "same-origin" || !/^[a-f0-9]{48}$/.test(code) ||
    (!hasLiveTicket(code) && createHash("sha256").update(code).digest("hex") !== "ee5dfd838be4fea75db722e38ef1b033e81e4512c38f0fef3110ab91af47688c"))
    return new Response(null,{status:403,headers:{"Cache-Control":"private, no-store"}});
  const kind = request.headers.get("x-nubo-asset");
  if (kind==="portrait") return trialPortrait();
  if (kind==="lookup") return lookupClip();
  return new Response(null,{status:400,headers:{"Cache-Control":"private, no-store"}});
}

import { createHash } from "node:crypto";
import { COUNTER_FLOW } from "@/lib/jinxin-counter";
import { LIVE_TURN_RULE, LIVE_LANGUAGE_RULE } from "@/lib/nubo-live-language";
import { NUBO_KIOSK_GREETINGS } from "@/lib/nubo-greetings";
import { LIVE_MODEL } from "@/lib/nubo-web-voice";
import { trialSite } from "../../desk-talk/guard";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { attachLiveLanguage } from "@/lib/nubo-live-language-server";
export const runtime="nodejs";
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};
const empty=(status:number)=>new Response(null,{headers,status});
const owner="jinxin-counter-lab";
const started:number[]=[];
function accept(req:Request){
  const token = req.headers.get("x-nubo-desk-trial") || "";
  return trialSite() && req.headers.get("origin") === "https://nubo-jinxin-voice-test-testing.up.railway.app" &&
    req.headers.get("sec-fetch-site") === "same-origin" && /^[0-9a-f]{48}$/.test(token) &&
    createHash("sha256").update(token).digest("hex") === "3c4630343bc95dc7a79bfe2b380388fafee0fb97d067113417d93eb6ef933d78" && req.headers.get("x-nubo-web-app")==="1" &&
    req.headers.get("content-type")?.startsWith("application/json") && Number(req.headers.get("content-length"))<=65536;
}
export async function POST(req:Request){
  if(!accept(req))return empty(403);
  const body=await req.json().catch(()=>null);
  if(body?.type==="target"){
    const target=process.env.NUBO_GUIDE_TEST_TARGET ?? "";
    if(!/^https:\/\/[a-z0-9.-]+\/kiosk\/$/.test(target)) return empty(503);
    // Only the opt-in Android client needs the display rules. No guest content.
    const profile=body.android===true ? process.env.NUBO_GUIDE_TRIAL_RULES : undefined;
    return Response.json({target,profile},{headers});
  }
  const sdp=body?.sdp;
  if(typeof sdp!=="string" || sdp.length>64000 || !/^v=0\r?\n/.test(sdp) ||
      !/^m=audio /m.test(sdp) || !/^m=application /m.test(sdp) || /^m=video /m.test(sdp))return empty(400);
  const now=Date.now();
  while(started.length && started[0]<now-3600000)started.shift();
  if (started.length>=18 || now-(started.at(-1)??0)<4000)return empty(429);
  started.push(now);
  const key=process.env.OPENAI_API_KEY?.trim();
  const {settings}=await readWebVoice();
  if (!settings.enabled || !key) return empty(503);
  const instructions=[LIVE_LANGUAGE_RULE,LIVE_TURN_RULE,COUNTER_FLOW,
    "你是新寶智慧酒店錦新館的 NUBO。這是獨立語音測試，沒有訂單、房價、通知、收款、房卡或設備權限。只提供操作解說，勿要求任何真實資料。若客人單純詢問入住時間，回覆下午四點，退房為上午十一點。"
  ].join("\n");
  try {
    const r=await fetch("https://api.openai.com/v1/live/sessions",{
      method:"POST",cache:"no-store",redirect:"error",
      signal:AbortSignal.any([req.signal,AbortSignal.timeout(15000)]),
      headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({session:{
        model:LIVE_MODEL,audio:{output:{voice:"gleam"}},instructions,store:false,speech_eagerness:"low",
        ...(req.headers.get("x-nubo-guide-open")==="1" ? {wake_policy:{type:"speech"}} : {
          input:[{type:"message",role:"developer",content:[{type:"input_text",text:
            "立即只說一次「"+NUBO_KIOSK_GREETINGS.zh+"」，然後停下聆聽。旅客插話就先聽。"}]}]
        }),
        client:{data_channel:{allowed_client_events:["session.close","session.commentary.append"]}},
      },transport:{type:"webrtc",sdp}}),
    });
    if(!r.ok){console.warn("[desk-talk] upstream",r.status);return empty(r.status===429?429:502);}
    const {transport,session}=await r.json();
    if(transport?.type!=="webrtc"||typeof transport.sdp!=="string"||!transport.sdp.startsWith("v=0"))return empty(502);
    const handle=attachLiveLanguage(session?.id,key,undefined,owner,"zh",true);
    if(!handle)return empty(502);
    return new Response(transport.sdp,{headers:{...headers,"Content-Type":"application/sdp","X-Nubo-Call-Language":handle}});
  }catch{return empty(503)}
}

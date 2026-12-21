import { LIVE_MODEL } from "@/lib/nubo-web-voice";
import {authorized,empty,headers} from "../access";
import {NUBO_KIOSK_GREETINGS} from "@/lib/nubo-greetings";
import {deliveryInstructions} from "@/lib/nubo-web-voice";
import {LIVE_TURN_RULE,LIVE_LANGUAGE_RULE} from "@/lib/nubo-live-language";
import {DESK_TURN_RULE} from "@/lib/nubo-desk-turn";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { attachLiveLanguage, setDeskFloor } from "@/lib/nubo-live-language-server";
export const runtime="nodejs";
const owner="desk-start-lab";
const started:number[]=[];
function accept(req:Request){
  return authorized(req) && req.headers.get("x-nubo-web-app")==="1" &&
    req.headers.get("content-type")?.startsWith("application/json") && Number(req.headers.get("content-length"))<=65536;
}
export async function PATCH(req:Request){
  if (!accept(req))return empty(403);
  const b=await req.json().catch(()=>null);
  if(typeof b?.handle!=="string" || b.handle.length!==36 ||
    !setDeskFloor(b.handle,owner,b.floor,b.seq))return empty(409);
  return empty(204);
}
export async function POST(req:Request){
  if(!accept(req))return empty(403);
  const body=await req.json().catch(()=>null);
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
  const guest=req.headers.get("x-nubo-opening")==="guest";
  const instructions=[LIVE_LANGUAGE_RULE,LIVE_TURN_RULE,DESK_TURN_RULE,
    "你是新寶智慧酒店的櫃檯 NUBO。這是獨立迎賓測試，入住下午四點，退房上午十一點。其他資訊未提供，請勿猜測。無法查房、訂房、通知、操作設備或處理個資。請依對方語言簡短回答。",
    guest?"旅客已開始說話，請直接回答，不要再打招呼。":"",
    ...deliveryInstructions(settings.delivery)].join("\n");
  const welcome="On connection immediately greet once in 台灣華語, using the same natural conversational pitch, tone and pace as all later answers. No higher greeting pitch. Read the following exactly, without an introduction or explanation: <say>"+NUBO_KIOSK_GREETINGS.zh+"</say> Then pause and listen. Skip or stop the greeting if the guest speaks. Respond to them in their language.";
  try {
    const r=await fetch("https://api.openai.com/v1/live/sessions",{
      method:"POST",cache:"no-store",redirect:"error",
      signal:AbortSignal.any([req.signal,AbortSignal.timeout(15000)]),
      headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({session:{
        model:LIVE_MODEL,audio:{output:{voice:"gleam"}},instructions,store:false,speech_eagerness:"low",
        ...(guest?{wake_policy:{type:"speech"}}:{input:[{type:"message",role:"developer",content:[{type:"input_text",text:welcome}]}]}),
        client:{data_channel:{allowed_client_events:["session.close"]}},
      },transport:{type:"webrtc",sdp}}),
    });
    if(!r.ok){console.warn("[desk-start] upstream",r.status);return empty(r.status===429?429:502);}
    const {transport,session}=await r.json();
    if(transport?.type!=="webrtc"||typeof transport.sdp!=="string"||!transport.sdp.startsWith("v=0"))return empty(502);
    const handle=attachLiveLanguage(session?.id,key,undefined,owner,"zh",true);
    if(!handle)return empty(502);
    return new Response(transport.sdp,{headers:{...headers,"Content-Type":"application/sdp","X-Nubo-Call-Language":handle}});
  }catch{return empty(503)}
}

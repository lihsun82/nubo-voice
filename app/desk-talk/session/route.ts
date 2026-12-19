import { allowed } from "../guard";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { LIVE_MODEL, deliveryInstructions } from "@/lib/nubo-web-voice";
import { attachLiveLanguage, setDeskFloor } from "@/lib/nubo-live-language-server";
import { LIVE_LANGUAGE_RULE, LIVE_TURN_RULE } from "@/lib/nubo-live-language";
import { DESK_TURN_RULE } from "@/lib/nubo-desk-turn";
export const runtime="nodejs";
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};
const empty=(status:number)=>new Response(null,{headers,status});
const owner="desk-talk-lab";
const started:number[]=[];
function accept(req:Request){
  return allowed(req) && req.headers.get("x-nubo-web-app")==="1" &&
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
  const instructions=[LIVE_LANGUAGE_RULE,LIVE_TURN_RULE,DESK_TURN_RULE,
    "你是新寶智慧酒店的櫃檯 NUBO。這是獨立插話測試。不處理真實訂單、查房、通知、設備操作、個資或即時查詢。需要這些功能時簡短說測試頁無法執行。回答以口語繁體中文為主，依旅客語言切換。",
    "本館入住下午四點，退房上午十一點，房卡留房內桌上，沒有早餐。可用這些資訊回答追問。其他未提供的旅館政策不可猜測。被打斷後只續接還沒說完的內容，改問新問題就直接處理新問題。",
    "保留自然聲線，以日常對話的 "+settings.speed.toFixed(2)+" 倍說話。",
    ...deliveryInstructions(settings.delivery)].join("\n");
  try {
    const r=await fetch("https://api.openai.com/v1/live/sessions",{
      method:"POST",cache:"no-store",redirect:"error",
      signal:AbortSignal.any([req.signal,AbortSignal.timeout(15000)]),
      headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({session:{
        model:LIVE_MODEL,audio:{output:{voice:settings.voice}},instructions,store:false,speech_eagerness:"low",
        input:[{type:"message",role:"developer",content:[{type:"input_text",text:
          "開場立刻用自然的台灣華語介紹入住、退房及房卡放置方式，依次說三件事，約十二秒，方便旅客中途插話。若被打斷先聽，不要硬把開場說完。"}]}],
        client:{data_channel:{allowed_client_events:["session.close"]}},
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

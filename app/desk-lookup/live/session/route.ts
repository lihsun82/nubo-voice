import {LIVE_LANGUAGE_RULE,LIVE_TURN_RULE} from "@/lib/nubo-live-language";
import {LIVE_MODEL} from "@/lib/nubo-web-voice";
import {readWebVoice} from "@/lib/nubo-web-voice-server";
import {JINXIN_ROOM_RATES} from "@/lib/nubo-jinxin-reference";
import {webVoiceTools} from "@/lib/nubo-live-tools";
import {allow,budget,empty,headers} from "../access";
import {taipeiDate} from "../dates";

export const runtime="nodejs";
const available=budget(18,3_600_000,4000);
const names=new Set(["pms_check_availability","pms_check_rest_availability","get_current_time"]);
const tools=webVoiceTools(null).filter(t=>names.has(t.name)).map(t=>{
  if(t.name!=="pms_check_availability")return t;
  const roomCode={type:"string",enum:["DOUBLE","TWIN","SINGLE","FAMILY",...JINXIN_ROOM_RATES.map(r=>r.code)],
    description:"泛指雙人房傳 DOUBLE、雙床房 TWIN、單人房 SINGLE、家庭或四人房 FAMILY。只給人數時免填。有完整房型名稱時才依對照表給代碼。"+JINXIN_ROOM_RATES.map(r=>r.name+"="+r.code).join("、")};
  return {...t,parameters:{...t.parameters,properties:{...t.parameters.properties,roomCode}}};
});

export async function POST(req:Request) {
  if (!allow(req,65536)) return empty(403);
  const body=await req.json().catch(()=>null);
  const sdp=body?.sdp;
  if (typeof sdp!=="string" || sdp.length>64000 || !/^v=0\r?\n/.test(sdp) ||
      !/^m=audio /m.test(sdp) || !/^m=application /m.test(sdp) || /^m=video /m.test(sdp)) return empty(400);
  if (!available()) return empty(429);
  const key=process.env.OPENAI_API_KEY?.trim();
  if (!key || !(await readWebVoice()).settings.enabled) return empty(503);
  const rules=[
    "你是新寶智慧酒店台中錦新館的 NUBO。這次僅供測試單間空房查詢。用旅客當下的語言簡短回答。",
    "台灣今天是 "+taipeiDate()+"，明天是 "+taipeiDate(Date.now()+86400000)+"。台灣時區 UTC+8。新的日期或條件一定要重新查詢。",
    "For every room availability request delegate to the backend. Use pms_check_availability for overnight stays, pms_check_rest_availability for short stays. Never invent a result. Wait for this turn's tool result before speaking about availability.",
    "住宿須知道入住日期、成人數、晚數或退房日。『今晚兩位住一晚』條件已齊，直接查。缺少時只追問缺少的條件，不猜晚數。改日期或人數時沿用本次其他已知條件。雙人房與雙床房不同。休息要確認開始時間及時長。只有現在才傳 now。",
    "房況查詢前不需要說請稍等，收到工具結果後一定要主動把結果講出來，不要只說正在查。查詢中安靜等候，不重複播報進度。只有 inventoryConfirmed 為 true 時才可按 speechText 與此次回傳的房型回答。只說一到兩個符合的房型，不唸代碼、間數、價格或系統術語。不得把其他房型當成指定房型。有可售房不代表能立刻入住。",
    "查不到、超時或資料不完整要說『目前無法確認即時房況』，不能猜測客滿或有房。superseded 代表舊要求已取消，略過結果，先聽新的需求。",
    "不接受訂單、保留房、變動房態、報價、訂單查詢、付款、聯絡人員或設備操作。不詢問個資、訂單號或證件。不要說已做了任何以上動作。",
  ].join("\n");
  try {
    const r=await fetch("https://api.openai.com/v1/live/sessions",{
      method:"POST",cache:"no-store",redirect:"error",
      signal:AbortSignal.any([req.signal,AbortSignal.timeout(15000)]),
      headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({session:{
        model:LIVE_MODEL,audio:{output:{voice:"gleam"}},instructions:[LIVE_LANGUAGE_RULE,LIVE_TURN_RULE,rules].join("\n"),
        store:false,speech_eagerness:"low",
        input:[{type:"message",role:"developer",content:[{type:"input_text",text:"立即只說一次「您好，我是錦新館的 NUBO。請問想查哪一天的空房？」然後停下聆聽。旅客插話就先聽。"}]}],
        delegation:{type:"responses",responses:{model:"gpt-5.4-mini",parallel_tool_calls:false,instructions:rules,tools}},
        client:{data_channel:{allowed_client_events:["session.close","response.item.create","response.create"]}},
      },transport:{type:"webrtc",sdp}}),
    });
    if(!r.ok){console.warn("[inventory-trial] voice",r.status);return empty(r.status===429?429:502);}
    const {transport}=await r.json();
    if(transport?.type!=="webrtc"||typeof transport.sdp!=="string"||!transport.sdp.startsWith("v=0"))return empty(502);
    return new Response(transport.sdp,{headers:{...headers,"Content-Type":"application/sdp"}});
  }catch{return empty(503)}
}

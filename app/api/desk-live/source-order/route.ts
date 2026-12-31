import {NextRequest,NextResponse} from "next/server";
import {origin,sandbox,trialPass,isT2Desk} from "@/lib/desk-live-pass";
import {workstationReady} from "@/lib/desk-pms-link";
import {getGuestDeviceSession} from "@/lib/nubo-admin-auth";
import {trialRoundTrip,testOrderConnection} from "@/lib/desk-order-probe";
import {liveOrderQuery,orderBudget,liveOrderConfigured} from "@/lib/desk-order-live";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const budget=orderBudget();
function json(data:object,status:number){
  return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
export async function POST(req:NextRequest){
  if(!sandbox()||req.headers.get("origin")!==origin||req.headers.get("x-nubo-desk-trial")!=="1"||
    req.headers.get("sec-fetch-site")==="cross-site"||req.headers.has("x-nubo-voice-room")||!trialPass(req)||
    await getGuestDeviceSession(req))return json({outcome:"expired",via:"none"},403);
  if (!budget(Date.now()))return json({outcome:"limited",via:"none"},429);
  const invalid=()=>json({outcome:"invalid",via:"none"},400);
  if(!req.headers.get("content-type")?.startsWith("application/json")||Number(req.headers.get("content-length"))>1024)return invalid();
  let input:unknown;
  try{
    const raw=await req.text();
    if(Buffer.byteLength(raw)>1024)return invalid();
    input=JSON.parse(raw);
  }catch{return invalid();}
  if(workstationReady()&&!isT2Desk(req))return json({outcome:"expired",via:"none"},403);
  if(input && typeof input==="object" && !Array.isArray(input) && Object.keys(input).length===1){
    if("checkConnection" in input&&input.checkConnection===true)return json(await testOrderConnection(req.signal),200);
    if("fixture" in input){
      const practice=await trialRoundTrip(input.fixture,req.signal);
      return json(practice,practice.via==="practice"?200:practice.outcome==="invalid"?400:503);
    }
  }
  if(!liveOrderConfigured())return json({outcome:"unavailable",via:"none"},503);
  const result=await liveOrderQuery(input,req.signal);
  return json(result,result.outcome==="invalid"?400:result.outcome==="limited"?429:result.via==="pms"?200:503);
}

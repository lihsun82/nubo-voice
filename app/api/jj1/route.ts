import {NextRequest,NextResponse} from "next/server";
import {origin,sandbox} from "@/lib/desk-live-pass";
import {getGuestDeviceSession} from "@/lib/nubo-admin-auth";
import {configured,jj1Pass,jj1Cookie,issueDemo} from "@/lib/jj1-access";
import {exchange,sci} from "@/lib/jj1-server";
import {readWebVoice} from "@/lib/nubo-web-voice-server";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers});
const budget=new Map<string,{count:number;until:number}>();
function allow(id:string,cap:number){
 const now=Date.now();
 for(const [key,val] of budget)if(val.until<=now)budget.delete(key);
 const entry=budget.get(id)??{count:0,until:now+60000};
 budget.set(id,entry);return ++entry.count<=cap;
}
export async function POST(req:NextRequest){
 if(!sandbox()||!configured()||req.headers.get("origin")!==origin||req.headers.get("x-jj1")!=="T3"||
    req.headers.get("sec-fetch-site")==="cross-site"||req.headers.has("x-nubo-voice-room")||
    await getGuestDeviceSession(req))return json({error:"isolated"},403);
 if(!req.headers.get("content-type")?.startsWith("application/json")||Number(req.headers.get("content-length"))>1024)return json({},400);
 try{
  const raw=await req.text();
  if(Buffer.byteLength(raw)>1024)return json({},400);
  const input=JSON.parse(raw);
  if(!input||typeof input!=="object"||Array.isArray(input))return json({},400);
  const session=jj1Pass(req);
  if(input.op==="connect"){
   if(!allow("connect",36))return json({},429);
   const issued=input.code?issueDemo(input.code):null;
   if(input.code?!issued:!session)return json({},401);
   const result=await sci({op:"health"},req.signal);
   if(result.status!==200||!("step" in result.body)||result.body.step!=="online")return json({},503);
   const voiceReady=!!process.env.OPENAI_API_KEY?.trim()&&(await readWebVoice()).settings.enabled;
   const res=json({sandbox:"SCI-JJ1-T3",voiceReady,staffEntry:(issued?.voice??session?.voice)===true,voice:(issued?.voice??session?.voice) && voiceReady});
   if(issued)res.cookies.set(jj1Cookie,issued.value,{httpOnly:true,sameSite:"strict",secure:true,path:"/",expires:new Date(issued.expiresAt)});
   return res;
  }
  if(!session)return json({},401);
  if(!allow(session.id,100)||(input.op==="quote"&&!allow("quote",40)))return json({},429);
  const result=await exchange(input,session.id,req.signal);
  return json(result.body,result.status);
 }catch{return json({error:"offline"},503)}
}

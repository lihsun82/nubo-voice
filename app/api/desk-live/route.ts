import {orderConfiguration} from "@/lib/desk-order-live";
import {NextRequest,NextResponse} from "next/server";
import {expiryFor,origin,passName,trialPass,valid,sandbox} from "@/lib/desk-live-pass";
import {getGuestDeviceSession} from "@/lib/nubo-admin-auth";
export const runtime="nodejs";
export async function POST(req:NextRequest){
  const reply=(status:number)=>NextResponse.json({ok:status===200,...(status===200?{orderMode:orderConfiguration()==="missing"?"practice":"live",orderConfig:orderConfiguration(),release:"T2"}:{})},{status,headers:{"Cache-Control":"private, no-store"}});
  if(!sandbox() || req.headers.get("origin")!==origin || req.headers.get("x-nubo-trial")!=="1")return reply(403);
  if(await getGuestDeviceSession(req))return reply(409);
  if(Number(req.headers.get("content-length"))>256)return reply(400);
  const value=await req.text();
  if(!value && trialPass(req))return reply(200);
  if(!valid(value))return reply(401);
  const res=reply(200);
  res.cookies.set(passName,value,{httpOnly:true,secure:true,sameSite:"strict",path:"/",expires:new Date(expiryFor(value))});
  return res;
}

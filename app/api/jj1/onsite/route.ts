import {NextRequest,NextResponse} from "next/server";
import {origin,sandbox} from "@/lib/desk-live-pass";
import {jj1Pass,stopAt} from "@/lib/jj1-access";
import {getGuestDeviceSession} from "@/lib/nubo-admin-auth";
import {relay} from "@/lib/jj1-attended";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const json=(data:object,status=200)=>NextResponse.json(data,{status,headers});
export async function POST(req:NextRequest){
 if(!sandbox()||process.env.RAILWAY_ENVIRONMENT_NAME!=="testing"||req.headers.get("origin")!==origin||
    req.headers.get("sec-fetch-site")!=="same-origin"||req.headers.get("x-jj1")!=="T52"||
    req.headers.get("content-type")!=="application/json"||req.headers.has("x-nubo-voice-room")||
    req.nextUrl.search||Number(req.headers.get("content-length"))>512)return json({},403);
 const session=jj1Pass(req);
 if(!session?.voice||await getGuestDeviceSession(req))return json({},403);
 try{
  const text=await req.text();
  if(Buffer.byteLength(text)>512)return json({},413);
  const data=JSON.parse(text);
  if(["listen","pair","request"].includes(data?.op)&&Math.min(session.expiresAt,stopAt)<Date.now()+10*60000)return json({},403);
  return json(relay(session.id,data));
 }catch(error){
  const code=(error as {status?:number})?.status;
  return json({},code&&[403,404,409,412,422,429,503].includes(code)?code:400);
 }
}

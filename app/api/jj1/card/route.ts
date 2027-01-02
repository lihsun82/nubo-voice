import {NextRequest,NextResponse} from "next/server";
import {origin,sandbox} from "@/lib/desk-live-pass";
import {jj1Pass} from "@/lib/jj1-access";
import {getGuestDeviceSession} from "@/lib/nubo-admin-auth";
import {cardLaunch} from "@/lib/jj1-card";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const json=(body:object,status:number)=>NextResponse.json(body,{status,headers});
export async function POST(req:NextRequest){
 if(!sandbox()||req.headers.get("origin")!==origin||req.headers.get("sec-fetch-site")!=="same-origin"||
    req.headers.get("x-jj1")!=="T4"||req.headers.has("x-nubo-voice-room")||
    req.nextUrl.search||req.headers.has("transfer-encoding")||Number(req.headers.get("content-length"))!==0||
    (req.body!==null&&(await req.text())!==""))return json({error:"isolated"},403);
 const session=jj1Pass(req);
 if(!session?.voice||await getGuestDeviceSession(req))return json({error:"denied"},403);
 const launch=cardLaunch(session.expiresAt);
 return launch?json(launch,200):json({error:"pms_unpaired"},503);
}

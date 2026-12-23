import {trialPass} from "@/lib/desk-live-pass";
import { NextRequest,NextResponse } from "next/server";
import { getGuestDeviceSession,isSameOriginRequest } from "@/lib/nubo-admin-auth";
import {deskDaily} from "@/lib/nubo-desk-almanac";
export async function POST(request:NextRequest) {
  if(!isSameOriginRequest(request)||request.headers.get("x-nubo-web-app")!=="1"||
      ((await getGuestDeviceSession(request)) ?? trialPass(request))?.room!==null) return new NextResponse(null,{status:403});
  const body=await request.text();
  if(body.length>256)return new NextResponse(null,{status:400});
  try {return NextResponse.json(deskDaily(JSON.parse(body)),{headers:{"Cache-Control":"no-store"}});}
  catch {return new NextResponse(null,{status:400});}
}

import { NextRequest,NextResponse } from "next/server";
import { getGuestDeviceSession,isSameOriginRequest } from "@/lib/nubo-admin-auth";
import {deskCalendar} from "@/lib/nubo-desk-lunar";
export async function POST(request:NextRequest) {
  if(!isSameOriginRequest(request)||request.headers.get("x-nubo-web-app")!=="1"||
      (await getGuestDeviceSession(request))?.room!==null) return new NextResponse(null,{status:403});
  const body=await request.text();
  if(body.length>256)return new NextResponse(null,{status:400});
  try {return NextResponse.json(deskCalendar(JSON.parse(body)),{headers:{"Cache-Control":"no-store"}});}
  catch {return new NextResponse(null,{status:400});}
}

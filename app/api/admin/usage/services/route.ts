import {NextRequest,NextResponse} from "next/server";
import {getAdminSession} from "@/lib/nubo-admin-auth";
import {serviceSnapshot} from "@/lib/nubo-service-store";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store",Vary:"Cookie"};
export async function GET(req:NextRequest){
  if(!await getAdminSession(req))return new NextResponse(null,{status:401,headers});
  try{return NextResponse.json(serviceSnapshot(req.headers.get("x-nubo-revision")),{headers});}
  catch{return new NextResponse(null,{status:503,headers});}
}

import {workstationPost} from "@/lib/desk-pms-link";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(req:Request){return workstationPost(req);}

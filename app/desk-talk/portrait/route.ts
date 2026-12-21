import { allowed } from "../guard";
import { trialPortrait } from "@/lib/nubo-trial-portrait";
export const runtime = "nodejs";
export async function POST(req:Request) {
  if (!allowed(req)) return new Response(null,{status:403,headers:{"Cache-Control":"private, no-store"}});
  return trialPortrait();
}

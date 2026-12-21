import {authorized,empty} from "../access";
import {trialPortrait} from "@/lib/nubo-trial-portrait";
export const runtime="nodejs";
export async function POST(req:Request){
  if(!authorized(req))return empty(403);
  return trialPortrait();
}

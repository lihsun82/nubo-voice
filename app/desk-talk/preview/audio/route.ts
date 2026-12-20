import {allowed} from "../../guard";
import {readWebVoice} from "@/lib/nubo-web-voice-server";
import {sampleSettings} from "../settings";
import {previewResponse} from "../lib/nubo-voice-demo";

export const runtime="nodejs";
const starts:number[]=[];
let busy=false;
const fail=(status:number,error:string)=>Response.json({error},{status,headers:{"Cache-Control":"private, no-store"}});
export async function POST(req:Request){
  if(!allowed(req)||req.headers.get("x-nubo-web-app")!=="1")return fail(403,"請使用完整測試連結。");
  const sample=req.headers.get("x-nubo-preview");
  if((sample!=="zh"&&sample!=="hum")||Number(req.headers.get("content-length"))>0)return fail(400,"試聽格式錯誤。");
  const key=process.env.OPENAI_API_KEY?.trim();
  if(!key||!(await readWebVoice()).settings.enabled)return fail(503,"語音服務尚未就緒。");
  const now=Date.now();
  while(starts.length&&starts[0]<now-3600000)starts.shift();
  if(busy||starts.length>=24)return fail(429,"請稍後再試。");
  busy=true;starts.push(now);
  return previewResponse(key,sampleSettings,sample,req,()=>{busy=false;});
}

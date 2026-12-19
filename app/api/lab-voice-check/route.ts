import {createHash} from "node:crypto";
import {previewAudio} from "@/lib/nubo-voice-demo";
import {WEB_DEFAULTS} from "@/lib/nubo-web-voice";
export const runtime="nodejs";
let budget=5;
export async function POST(request: Request) {
  if(process.env.RAILWAY_ENVIRONMENT_ID!=="270ec68e-c228-4998-b520-9afc1bfea2ed" ||
     process.env.RAILWAY_SERVICE_ID!=="a4c92987-dcf5-4bf8-9bf7-4fd26e90f768" ||
     Date.now()>Date.parse("2026-12-19T15:40:00Z") || budget<=0 ||
     createHash("sha256").update(request.headers.get("x-qa")??"").digest("hex")!=="1888ddfa13d9c031d4aa42fd1da3e6a3dead59ad2f418f5478a9c6f7824125fd")
     return new Response(null,{status:404});
  budget--;
  try {
    const mode=request.headers.get("x-sample");
    const wav=await previewAudio(process.env.OPENAI_API_KEY!,{...WEB_DEFAULTS,voice:mode==="bailin"?"bailin":"gleam"},mode==="hum"?"hum":"zh",request.signal);
    return new Response(wav,{headers:{"Content-Type":"audio/wav","Cache-Control":"no-store"}});
  } catch {return new Response(null,{status:502});}
}

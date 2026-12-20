import WebSocket from "ws";
import { allowed } from "../guard";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { LIVE_MODEL } from "@/lib/nubo-web-voice";
import { labInstructions } from "../song";

export const runtime="nodejs";
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};
const empty=(status:number)=>new Response(null,{headers,status});
// Short-lived lab only. Fixed test cases, no microphone, custom prompts,
// guest data, storage, tools, or access to a paired device.
const cases={
  sing:"唱首歌給我聽", hum:"哼一段旋律給我聽", ability:"你會唱歌嗎",
  repeat:"再唱一首", polite:"可以唱一段嗎", cancel:"別唱了，幾點退房？",
  theme:"請為台中的夜晚唱一首歌", play:"幫我播放下一首歌",
} as const;
const recent:number[]=[];
let working=false;
export async function POST(req:Request){
  if(!allowed(req)||req.headers.get("x-nubo-web-app")!=="1")return empty(403);
  const name=req.headers.get("x-nubo-song-check");
  if(!name||!Object.hasOwn(cases,name)||req.body!==null&&req.headers.get("content-length")!=="0")return empty(400);
  const key=process.env.OPENAI_API_KEY?.trim();
  const {settings}=await readWebVoice();
  if(!settings.enabled||!key)return empty(503);
  const now=Date.now();
  while(recent.length && recent[0]<=now-3600000)recent.shift();
  if(working || recent.length>=16 || now-(recent.at(-1)??0)<4000)return empty(429);
  working=true;
  recent.push(now);
  try{
    const message=(role:"developer"|"user"|"assistant",text:string)=>({type:"message",role,content:[{type:role==="assistant"?"output_text":"input_text",text}]});
    const session={
      model:LIVE_MODEL, store:false, speech_eagerness:"low",
      audio:{format:{type:"audio/pcm",rate:24000},output:{voice:"gleam"}},
      instructions:labInstructions(settings),
      input:[
        ...(name==="repeat"||name==="cancel"?[message("user",cases.sing),message("assistant","月光輕輕搖，星星說晚安。")]:[]),
        message("user",cases[name as keyof typeof cases]),
        message("developer","請現在直接回應旅客最後一句話，然後停下來聆聽。"),
      ]
    };
    const sample=await listen(key,session,req.signal);
    return Response.json(sample,{headers});
  }catch{return empty(502);}
  finally{working=false;}
}

async function listen(key:string,session:object,signal:AbortSignal){
  return new Promise<{pcm:string;caption:string}>((resolve,reject)=>{
    signal.throwIfAborted();
    const ws=new WebSocket("wss://api.openai.com/v1/live/sessions",{
      headers:{Authorization:"Bearer "+key},handshakeTimeout:6000,perMessageDeflate:false,maxPayload:1<<20,
    });
    const chunks:Buffer[]=[];
    let size=0,last=0,ready=false,finished=false,caption="";
    const silence=JSON.stringify({type:"session.input_audio.append",audio:Buffer.alloc(4800).toString("base64")});
    const timer=setInterval(()=>{
      if(!ready||ws.readyState!==WebSocket.OPEN)return;
      if(last && Date.now()-last>1200)return end(true);
      if(ws.bufferedAmount<64000)ws.send(silence);
    },100);
    const limit=setTimeout(()=>end(false),15000);
    const cancel=()=>end(false);
    function end(ok:boolean){
      if(finished)return;
      finished=true;
      clearInterval(timer);clearTimeout(limit);signal.removeEventListener("abort",cancel);
      if(ready&&ws.readyState===WebSocket.OPEN){
        ws.send(JSON.stringify({type:"session.close"}));
        const terminate=setTimeout(()=>ws.terminate(),1800);
        terminate.unref();
        ws.once("close",()=>clearTimeout(terminate));
      }else ws.terminate();
      if(ok&&last&&size>4800)resolve({pcm:Buffer.concat(chunks).toString("base64"),caption});
      else reject(Error("unavailable"));
    }
    signal.addEventListener("abort",cancel,{once:true});
    ws.on("error",cancel);
    ws.once("close",()=>end(false));
    ws.once("open",()=>{if(!finished)ws.send(JSON.stringify({type:"session.start",session}));});
    ws.on("message",raw=>{
      try{
        const ev=JSON.parse(raw.toString());
        if(ev.type==="session.closed"){ws.close();end(true);return;}
        if(finished)return;
        if(ev.type==="error"||ev.type==="session.error")return end(false);
        if(ev.type==="session.started")ready=true;
        if(ev.type==="session.output_transcript.delta"&&typeof ev.delta==="string")caption=(caption+ev.delta).slice(0,240);
        if(ev.type!=="session.output_audio.delta"||!ready)return;
        const data=Buffer.from(ev.delta,"base64");
        if(data.length%2||data.length>480000)return end(false);
        for(let i=0;i<data.length;i+=2)if(Math.abs(data.readInt16LE(i))>64){last=Date.now();break;}
        if(!last)return;
        chunks.push(data);size+=data.length;
        if(size>=480000)end(true);
      }catch{end(false);}
    });
  });
}

import WebSocket from "ws";
import { maxPreviewBytes, previewWav } from "./nubo-preview-pcm.ts";
import { NUBO_SELECTED_GREETINGS } from "../../../../lib/nubo-greetings.ts";
import { humDirection, LIVE_MODEL, STUDIO, voiceDirections, type WebVoiceSettings } from "./nubo-web-voice.ts";

export type Sample = keyof typeof NUBO_SELECTED_GREETINGS | "hum";
const languages = { zh:"Taiwan Mandarin", nan:"Taiwanese Hokkien", ja:"Japanese", ko:"Korean", vi:"Vietnamese", en:"English" };
export function sampleSession(s:WebVoiceSettings, sample:Sample) {
  const text=sample==="hum" ? humDirection((s.studio??STUDIO).hum)+" 現在立刻開始，直接發出哼唱聲一次，不說任何話，然後安靜。"
    : "Begin speaking now. Read this greeting exactly once in "+languages[sample]+", no introduction: <say>"+NUBO_SELECTED_GREETINGS[sample]+"</say>";
  return {model:LIVE_MODEL,store:false,
    instructions:[...voiceDirections(s,true),"Perform the requested short voice sample immediately, once. Then stay silent. No tools or other conversation."].join("\n"),
    audio:{format:{type:"audio/pcm",rate:24000},output:{voice:s.voice}},
    input:[{type:"message",role:"developer",content:[{type:"input_text",text}]}]};
}

// A short, server-owned session. No microphone, guest history, tools, room
// context, client instructions, or persistent audio file.
export function previewAudio(key:string,settings:WebVoiceSettings,sample:Sample,signal:AbortSignal,
  emit?:(data:Uint8Array)=>void,connect=(url:string,options:WebSocket.ClientOptions)=>new WebSocket(url,options)) {
  return new Promise<Uint8Array<ArrayBuffer>>((resolve,reject)=>{
    signal.throwIfAborted();
    const socket=connect("wss://api.openai.com/v1/live/sessions",{
      headers:{Authorization:"Bearer "+key},handshakeTimeout:6000,perMessageDeflate:false,maxPayload:1<<20,
    });
    const chunks:Buffer[]=[];
    const session=sampleSession(settings,sample);
    let size=0, lastSound=0, started=0, done=false, reminded=false, voiced=0;
    const silence=JSON.stringify({type:"session.input_audio.append",audio:Buffer.alloc(4800).toString("base64")});
    const clock=setInterval(()=>{
      if(done||!started||socket.readyState!==WebSocket.OPEN)return;
      const now=Date.now();
      if(lastSound && now-lastSound>1050){finish(true);return;}
      if(socket.bufferedAmount>=64000)return;
      try{
        if(!lastSound&&!reminded&&now-started>=5500){
          reminded=true;
          socket.send(JSON.stringify({type:"session.instructions.append",event_id:"preview_once",delegation_id:null,
            content:session.input[0].content[0].text}));
        }
        socket.send(silence);
      }catch{finish(false);}
    },100);
    const limit=setTimeout(()=>finish(!!lastSound),24000);
    const cancel=()=>finish(false);
    function finish(success:boolean) {
      if(done)return;
      done=true;
      clearTimeout(limit);clearInterval(clock);signal.removeEventListener("abort",cancel);
      if(started && socket.readyState===WebSocket.OPEN) {
        socket.send(JSON.stringify({type:"session.close"}));
        const cleanup=setTimeout(()=>socket.terminate(),1800);
        cleanup.unref();
        socket.once("close",()=>clearTimeout(cleanup));
      } else socket.terminate();
      if(success&&lastSound&&size>=4800&&voiced>=100)resolve(previewWav(Buffer.concat(chunks)));
      else reject(new Error("preview unavailable"));
    }
    signal.addEventListener("abort",cancel,{once:true});
    socket.on("error",cancel);
    socket.once("close",()=>finish(false));
    socket.once("open",()=>{
      if(!done)socket.send(JSON.stringify({type:"session.start",session}));
    });
    socket.on("message",raw=>{
      try{
        const ev=JSON.parse(raw.toString());
        if(ev.type==="session.closed"){socket.close();finish(true);return;}
        if(done)return;
        if(ev.type==="error"&&ev.error?.client_event_id==="preview_once")return;
        if(ev.type==="error"||ev.type==="session.error"){finish(false);return;}
        if(ev.type==="session.started")started=Date.now();
        if(ev.type!=="session.output_audio.delta"||!started)return;
        const data=Buffer.from(ev.delta,"base64");
        if(data.length%2 || data.length>maxPreviewBytes){finish(false);return;}
        let count=0;
        for(let i=0;i<data.length;i+=2)if(Math.abs(data.readInt16LE(i))>64)count++;
        if(count>=6){lastSound=Date.now();voiced+=count;}
        if(!lastSound)return;
        const clip=data.subarray(0,maxPreviewBytes-size);
        chunks.push(clip);size+=clip.length;
        emit?.(new Uint8Array(clip));
        if(size>=maxPreviewBytes)finish(true);
      }catch{finish(false);}
    });
  });
}

// The active slot covers the ENTIRE stream. A cancelled reader closes the
// upstream session even on runtimes that do not propagate request aborts.
export async function previewResponse(key:string,settings:WebVoiceSettings,sample:Sample,req:Request,release:()=>void) {
  const common={"Cache-Control":"private, no-store, no-transform","X-Content-Type-Options":"nosniff","Vary":"Accept"};
  if(req.headers.get("accept")!=="audio/pcm"){
    try{
      const data=await previewAudio(key,settings,sample,req.signal);
      return new Response(data,{headers:{...common,"Content-Type":"audio/wav"}});
    }finally{release();}
  }
  const stop=new AbortController();
  let sent=false;
  const stream=new ReadableStream<Uint8Array>({
    start(controller){
      const signal=AbortSignal.any([req.signal,stop.signal]);
      void previewAudio(key,settings,sample,signal,data=>{sent=true;controller.enqueue(data)}).then(()=>{
        if(!stop.signal.aborted)controller.close();
      },()=>{
        // A clean empty response lets the client distinguish a silent
        // generation from a cancelled network request. Reject partial audio.
        if(!stop.signal.aborted){
          if(sent)controller.error(Error("interrupted"));
          else controller.close();
        }
      }).finally(release);
    },
    cancel(){stop.abort();}
  });
  return new Response(stream,{headers:{...common,"Content-Type":"audio/pcm;rate=24000","X-Accel-Buffering":"no"}});
}

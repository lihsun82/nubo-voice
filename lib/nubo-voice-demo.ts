import WebSocket from "ws";
import { NUBO_SELECTED_GREETINGS } from "./nubo-greetings.ts";
import { humDirection, LIVE_MODEL, STUDIO, voiceDirections, type WebVoiceSettings } from "./nubo-web-voice.ts";

export type Sample = keyof typeof NUBO_SELECTED_GREETINGS | "hum";
const languages = { zh:"Taiwan Mandarin", nan:"Taiwanese Hokkien", ja:"Japanese", ko:"Korean", vi:"Vietnamese", en:"English" };
export function sampleSession(s:WebVoiceSettings, sample:Sample) {
  const text=sample==="hum" ? humDirection((s.studio??STUDIO).hum)+" 直接發出哼唱聲，不說任何話。"
    : "Read this greeting exactly once in "+languages[sample]+", no introduction: <say>"+NUBO_SELECTED_GREETINGS[sample]+"</say>";
  return {model:LIVE_MODEL,store:false,
    instructions:[...voiceDirections(s,true),"Perform the requested short voice sample immediately, once. Then stay silent. No tools or other conversation."].join("\n"),
    audio:{format:{type:"audio/pcm",rate:24000},output:{voice:s.voice}},
    input:[{type:"message",role:"developer",content:[{type:"input_text",text}]}]};
}

// A short, server-owned session. No microphone, guest history, tools, room
// context, client instructions, or persistent audio file.
function wav(pcm:Buffer) {
  const bytes=Buffer.alloc(44+pcm.length);
  bytes.write("RIFF");bytes.writeUInt32LE(36+pcm.length,4);bytes.write("WAVEfmt ",8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(24000,24);bytes.writeUInt32LE(48000,28);
  bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write("data",36);
  bytes.writeUInt32LE(pcm.length,40);pcm.copy(bytes,44);
  return new Uint8Array(bytes);
}
export function previewAudio(key:string,settings:WebVoiceSettings,sample:Sample,signal:AbortSignal) {
  return new Promise<Uint8Array<ArrayBuffer>>((resolve,reject)=>{
    signal.throwIfAborted();
    const socket=new WebSocket("wss://api.openai.com/v1/live/sessions",{
      headers:{Authorization:"Bearer "+key},handshakeTimeout:6000,perMessageDeflate:false,maxPayload:1<<20,
    });
    const chunks:Buffer[]=[];
    let size=0, lastSound=0, started=false, done=false;
    const silence=JSON.stringify({type:"session.input_audio.append",audio:Buffer.alloc(4800).toString("base64")});
    const clock=setInterval(()=>{
      if(done||!started||socket.readyState!==WebSocket.OPEN)return;
      if(lastSound && Date.now()-lastSound>950){finish(true);return;}
      if(socket.bufferedAmount<64000)socket.send(silence);
    },100);
    const limit=setTimeout(()=>finish(false),15000);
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
      if(success && lastSound>0 && size>4800)resolve(wav(Buffer.concat(chunks)));
      else reject(new Error("preview unavailable"));
    }
    signal.addEventListener("abort",cancel,{once:true});
    socket.on("error",cancel);
    socket.once("close",()=>finish(false));
    socket.once("open",()=>{
      if(!done)socket.send(JSON.stringify({type:"session.start",session:sampleSession(settings,sample)}));
    });
    socket.on("message",raw=>{
      try{
        const ev=JSON.parse(raw.toString());
        if(ev.type==="session.closed"){socket.close();finish(true);return;}
        if(done)return;
        if(ev.type==="error"||ev.type==="session.error"){finish(false);return;}
        if(ev.type==="session.started")started=true;
        if(ev.type!=="session.output_audio.delta"||!started)return;
        const data=Buffer.from(ev.delta,"base64");
        if(data.length%2 || data.length>480000){finish(false);return;}
        let audible=false;
        for(let i=0;i<data.length;i+=2)if(Math.abs(data.readInt16LE(i))>64){audible=true;break;}
        if(audible)lastSound=Date.now();
        if(!lastSound)return;
        chunks.push(data);size+=data.length;
        if(size>=480000)finish(true);
      }catch{finish(false);}
    });
  });
}

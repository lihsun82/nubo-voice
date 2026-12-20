import {previewBuffer,previewRate} from "./nubo-preview-pcm.ts";

export class PreviewError extends Error {}
export async function playPreview(request:(signal:AbortSignal)=>Promise<Response>,signal:AbortSignal,
  onPlaying:(backup:boolean)=>void,onReady:(wav:Uint8Array<ArrayBuffer>,backup:boolean)=>void,
  backupUrl?:string) {
  signal.throwIfAborted();
  const ctx=new AudioContext({latencyHint:"interactive"});
  const abort=()=>{if(ctx.state!=="closed")void ctx.close().catch(()=>{});};
  signal.addEventListener("abort",abort,{once:true});
  let timer:ReturnType<typeof setTimeout>|undefined;
  let last:Promise<void>|undefined,at=0,playing=false,backup=false;
  // Start each packet on the same audio clock, with a small jitter buffer.
  function queue(buffer:AudioBuffer){
    signal.throwIfAborted();
    const source=ctx.createBufferSource();
    source.buffer=buffer;
    source.connect(ctx.destination);
    last=new Promise<void>(resolve=>{
      source.onended=()=>{source.disconnect();resolve()};
    });
    at=Math.max(ctx.currentTime+(at?0.012:0.14),at);
    source.start(at);at+=buffer.duration;
    if(!playing){playing=true;onPlaying(backup);}
  }
  function add(samples?:Float32Array){
    if(!samples)return;
    const b=ctx.createBuffer(1,samples.length,previewRate);
    b.getChannelData(0).set(samples);
    queue(b);
  }
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  const check=()=>{if(ctx.state!=="running")throw new PreviewError("瀏覽器暫停播放，請解除靜音再試。");};
  try{
    // Resume synchronously from the user gesture, before any network wait.
    const failed=new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new PreviewError("瀏覽器未啟用聲音，請允許這個網站播放音訊。")),3500);
    });
    await Promise.race([ctx.resume(),failed]);
    clearTimeout(timer);
    signal.throwIfAborted();check();
    const r=await request(signal);
    signal.throwIfAborted();
    if(!r.ok){
      const err=await r.json().catch(()=>null);
      throw new PreviewError(err?.error||"無法取得試聽，請稍後重試。");
    }
    const type=r.headers.get("content-type")||"";
    if(type.startsWith("audio/wav")){
      const bytes=await r.arrayBuffer();
      const audio=await ctx.decodeAudioData(bytes.slice(0));
      if(!audio.length)throw new PreviewError("音檔沒有聲音，請重新試聽。");
      onReady(new Uint8Array(bytes),false);check();queue(audio);
    }else if(type.startsWith("audio/pcm")&&r.body){
      reader=r.body.getReader();
      const clip=previewBuffer();
      while(true){
        const part=await reader.read();
        signal.throwIfAborted();
        if(part.done)break;
        add(clip.push(part.value));
      }
      add(clip.drain());
      if(!playing&&backupUrl){
        // No sound was delivered. Clearly label the fixed preset and never
        // overlay it on a partial live take or a deliberately stopped clip.
        signal.throwIfAborted();
        const fallback=await fetch(backupUrl,{signal,credentials:"omit",redirect:"error"});
        if(!fallback.ok)throw new PreviewError("未取得備用範例，請再試一次。");
        const bytes=await fallback.arrayBuffer();
        const audio=await ctx.decodeAudioData(bytes.slice(0));
        if(!audio.length)throw new PreviewError("備用範例無法解碼。");
        signal.throwIfAborted();
        backup=true;
        onReady(new Uint8Array(bytes),true);check();queue(audio);
      }else{
        let wav;
        try{wav=clip.finish();}catch{throw new PreviewError("未收到有效語音，請再按一次試聽。");}
        onReady(wav,false);check();
      }
    }else throw new PreviewError("試聽格式無法辨識，請重新整理後再試。");
    if(!last)throw new PreviewError("未收到試聽音訊，請再試一次。");
    const stalled=new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new PreviewError("播放已暫停，請按重播。")),Math.max(0,at-ctx.currentTime)*1000+2500);
    });
    const cancelled=new Promise<void>(resolve=>signal.addEventListener("abort",()=>resolve(),{once:true}));
    await Promise.race([last,stalled,cancelled]);
  }finally{
    clearTimeout(timer);
    void reader?.cancel().catch(()=>{});
    signal.removeEventListener("abort",abort);abort();
  }
}

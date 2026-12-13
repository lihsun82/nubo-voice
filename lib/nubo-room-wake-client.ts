// A visible paired room owns one short-lived, local-only wake session.
export type WakeState = "off"|"loading"|"ready"|"busy"|"media"|"denied"|"unsupported"|"failed"|"invalid";
const root="/room-wake-v1/";
type Options = { room:string; phrase:string; update:(state:WakeState)=>void; hit:()=>void };
export function startRoomWake(options:Options) {
  const abort=new AbortController();
  let worker:Worker|undefined;
  let context:AudioContext|undefined;
  let stream:MediaStream|undefined;
  let capture:AudioWorkletNode|undefined;
  let source:MediaStreamAudioSourceNode|undefined;
  let pending=0, generation=0, timer=0, watchdog=0, lastBlock=0;
  let ready=false, busy=false, media=false, disposed=false;
  const enabled=()=> !disposed && !document.hidden && !busy && !media;
  function release() {
    generation++;
    clearTimeout(timer);
    clearInterval(watchdog);
    if(capture) {
      capture.port.onmessage=null;
      capture.port.close();
      capture.disconnect();
    }
    source?.disconnect();
    source=undefined;capture=undefined;
    stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});
    stream=undefined;
    pending=0;
    if(ready) worker?.postMessage({reset:true,id:generation});
  }
  function stop(reason:WakeState="off") {
    if(disposed) return;
    disposed=true;
    abort.abort();
    clearTimeout(initLimit);
    ready=false;
    release();
    worker?.terminate();
    void context?.close().catch(()=>{});
    window.removeEventListener("pointerdown",resumeAudio,true);
    window.removeEventListener("keydown",resumeAudio,true);
    options.update(reason);
  }
  const initLimit=window.setTimeout(()=>stop("failed"),45000);
  const resumeAudio=()=>{
    if(enabled() && context?.state==="suspended") void context.resume().catch(()=>{});
  };
  window.addEventListener("pointerdown",resumeAudio,true);
  window.addEventListener("keydown",resumeAudio,true);

  async function listen(id:number) {
    if(id!==generation || !enabled() || !context || !worker) return;
    try {
      timer=window.setTimeout(()=>{if(id===generation) stop("failed");},30000);
      // Permission may have changed while the model was loading or during a call.
      const permission=await navigator.permissions.query({name:"microphone" as PermissionName});
      if(id!==generation || !enabled()) return;
      if(permission.state!=="granted") return stop("denied");
      const mic=await navigator.mediaDevices.getUserMedia({video:false,audio:{
        channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:true,
      }});
      if(id!==generation || !enabled()) { mic.getTracks().forEach(t=>t.stop());return; }
      clearTimeout(timer);
      stream=mic;
      // Start Web Audio with an active microphone so a cold browser can resume.
      resumeAudio();
      for(const t of mic.getTracks()) t.onended=()=>{if(id===generation) stop("failed");};
      worker.postMessage({reset:true,id});
      const node=new AudioWorkletNode(context,"nubo-room-wake",{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
      capture=node;
      const rate=context.sampleRate;
      // Keep short rendering stalls from dropping syllables. Cap queued audio at 1.5 s.
      const maxPending=Math.max(4, Math.floor(rate*1.5/2048));
      let initial=true;
      node.onprocessorerror=()=>{if(id===generation) stop("failed");};
      node.port.onmessage=({data}:{data:Float32Array})=>{
        if(id!==generation || !enabled() || pending>=maxPending) return;
        pending++;
        worker?.postMessage({samples:data,rate,id},[data.buffer as ArrayBuffer]);
      };
      source=context.createMediaStreamSource(mic);
      source.connect(node).connect(context.destination);
      lastBlock=performance.now();
      worker.onmessage=({data})=>{
        if(id!==generation || !enabled()) return;
        if(data.state==="error") return stop("failed");
        if(data.id!==id) return;
        pending=Math.max(0,pending-1);
        lastBlock=performance.now();
        if(data.state==="hit") {
          busy=true;
          release();
          options.update("busy");
          options.hit();
        } else if(initial && data.state==="next") {
          initial=false;
          options.update("ready");
        }
      };
      watchdog=window.setInterval(()=>{if(performance.now()-lastBlock>8000) stop("failed");},2000);
    } catch(error) {
      if(id===generation && !disposed) stop((error as Error)?.name==="NotAllowedError"?"denied":"failed");
    }
  }
  function refresh() {
    if(disposed) return;
    release();
    if(!enabled()) return options.update(media?"media":"busy");
    options.update("loading");
    if(ready) {
      const id=generation;
      timer=window.setTimeout(()=>void listen(id),750);
    }
  }
  async function prepare() {
    if(!window.AudioContext || !window.AudioWorkletNode || !window.Worker ||
       !navigator.mediaDevices?.getUserMedia || !window.WebAssembly) return stop("unsupported");
    try {
      try {context=new AudioContext({sampleRate:16000});}
      catch {context=new AudioContext();}
      const [response]=await Promise.all([
        fetch("/api/room-wake",{method:"POST",cache:"no-store",signal:abort.signal,
          headers:{"Content-Type":"application/json","X-Nubo-Voice-Room":options.room},
          body:"{}"}),
        context.audioWorklet.addModule(root+"capture.js"),
      ]);
      if (disposed) return;
      if (response.status===422) return stop("invalid");
      const result=await response.json();
      if(disposed) return;
      if(!response.ok || result.phrase!==options.phrase || !result.matches?.length) return stop("failed");
      worker=new Worker(root+"detector.js",{type:"module"});
      worker.onerror=()=>stop("failed");
      worker.onmessage=({data})=>{
        if(disposed) return;
        if(data.state!=="ready") return stop("failed");
        clearTimeout(initLimit);
        ready=true;
        refresh();
      };
      worker.postMessage({matches:result.matches});
    } catch {stop("failed");}
  }
  options.update("loading");
  void prepare();
  return {
    stop,
    setBusy(value:boolean){if(value!==busy){busy=value; refresh();}},
    setMedia(value:boolean){if(value!==media){media=value; refresh();}},
  };
}

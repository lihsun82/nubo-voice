// A visible paired room owns one short-lived, local-only wake session.
import { validLevel, type PilotState } from "./nubo-wake-pilot";
import { startWakeMeter } from "./nubo-wake-meter";
export type WakeState = PilotState;
const root="/room-wake-v1/";
type Options = { level?:number; localGrant?:boolean; room:string; phrase:string; update:(state:WakeState)=>void; hit:(takeMic:()=>MediaStream|undefined)=>void };
export function startRoomWake(options:Options) {
  const pilot = options.room==="201" && validLevel(options.level);
  const abort=new AbortController();
  let worker:Worker|undefined;
  let context:AudioContext|undefined;
  let stream:MediaStream|undefined;
  let capture:AudioWorkletNode|undefined;
  let source:MediaStreamAudioSourceNode|undefined;
  let meter:ReturnType<typeof startWakeMeter>|undefined;
  let pending=0, generation=0, timer=0, watchdog=0, lastBlock=0;
  let ready=false, busy=false, disposed=false;
  const enabled=()=> !disposed && !document.hidden && !busy;
  function release() {
    generation++;
    meter?.stop(); meter=undefined;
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
      // Some X1 WebViews keep the site in "prompt" even after a successful
      // explicit local grant. Never request unattended access on first use.
      const grantedHere = pilot && options.localGrant;
      const permission=await Promise.resolve().then(()=>navigator.permissions.query({name:"microphone" as PermissionName}))
        .catch(()=>grantedHere ? null : Promise.reject(new Error("permission")));
      if(id!==generation || !enabled()) return;
      if(permission?.state==="denied" || (!grantedHere && permission?.state!=="granted")) return stop("denied");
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
      if(pilot) meter=startWakeMeter();
      const rate=context.sampleRate;
      // Keep short rendering stalls from dropping syllables. Cap queued audio at 1.5 s.
      const maxPending=Math.max(4, Math.floor(rate*1.5/2048));
      let initial=true;
      let lastSignal = performance.now(), silent = false;
      const started = lastSignal;
      let suspended = false;
      node.onprocessorerror=()=>{if(id===generation) stop("failed");};
      node.port.onmessage=({data}:{data:Float32Array})=>{
        if(id!==generation || !enabled() || pending>=maxPending) return;
        meter?.push(data,performance.now());
        if(pilot && data.some(sample=>Math.abs(sample)>0.00003)) lastSignal=performance.now();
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
          // Clone only after a verified hit. Stop the recognizer track, then
          // let a validated Live call take exclusive ownership synchronously.
          let next:MediaStream|undefined;
          try { if (mic.active) next=mic.clone(); } catch { /* normal mic request */ }
          release();
          options.update("busy");
          try { options.hit(()=>{const taken=next; next=undefined; return taken;}); }
          finally { next?.getTracks().forEach(t=>t.stop()); }
        } else if(data.state==="next" && (initial || pilot)) {
          const quiet=pilot && lastSignal===started;
          const lost=pilot && performance.now()-lastSignal>6000;
          if (initial || suspended || silent!==lost || (quiet && !lost)) {
            if (quiet && !lost) return;
            initial=false;
            suspended=false;
            silent=lost;
            options.update(silent ? "silent" : "ready");
          }
        }
      };
      watchdog=window.setInterval(()=>{
        if(pilot && context?.state==="suspended") {
          if(!suspended) options.update("suspended");
          suspended=true;
          resumeAudio();
        }
        if(performance.now()-lastBlock>8000) stop("failed");
      },2000);
    } catch(error) {
      if(id===generation && !disposed) stop((error as Error)?.name==="NotAllowedError"?"denied":"failed");
    }
  }
  function refresh() {
    if(disposed) return;
    release();
    if(!enabled()) return options.update("busy");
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
          headers:{"Content-Type":"application/json","X-Nubo-Voice-Room":options.room,
            ...(pilot ? {"X-Nubo-Wake-Engine":"2"} : {})},
          body:"{}"}),
        context.audioWorklet.addModule(root+"capture.js"),
      ]);
      if (disposed) return;
      if (response.status===422) return stop("invalid");
      const result=await response.json();
      if(disposed) return;
      if(!response.ok || result.phrase!==options.phrase || !result.matches?.length) return stop("failed");
      if(pilot && result.level!==options.level) return stop("failed");
      worker=new Worker(root+(pilot ? "detector-201.js?v=21" : "detector.js"),{type:"module"});
      worker.onerror=()=>stop("failed");
      worker.onmessage=({data})=>{
        if(disposed) return;
        if(data.state!=="ready" || (pilot && data.paths!==32)) return stop("failed");
        clearTimeout(initLimit);
        ready=true;
        refresh();
      };
      worker.postMessage({matches:result.matches,...(pilot ? {level:result.level} : {})});
    } catch {stop("failed");}
  }
  options.update("loading");
  void prepare();
  return {
    stop,
    setBusy(value:boolean){if(value!==busy){busy=value; refresh();}},
  };
}

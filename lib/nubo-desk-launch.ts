// Local resources only. No device acquisition, remote credentials, SDP upload
// or cloud session while waiting for the face gate.
export type LaunchPhase = "camera"|"model"|"face"|"wake"|"offer"|"reply"|"connected"|"sound";
export type Mark = (phase:LaunchPhase, at?:number)=>void;

export function prepareFaceEngine() {
  const controller=new AbortController();
  // Break the serial ESM -> JS -> WASM -> detector -> landmarks waterfall.
  // The worker streams WASM itself. Avoid fetching it twice on browsers
  // that omit large WASM responses from the HTTP cache.
  for(const file of ["runtime.mjs","wasm-utils.mjs","litert_wasm_compat_internal.js",
    "face_detector.tflite","face_landmarks_detector.tflite"]) {
    void fetch("/desk-face/start-v1/"+file,{cache:"force-cache",signal:controller.signal})
      .then(r=>r.ok?r.blob():undefined).catch(()=>{});
  }
  const worker=new Worker("/desk-face/engine/start-v1.js");
  let done!:(success:boolean)=>void;
  const ready=new Promise<boolean>(resolve=>{done=resolve;});
  const deadline=window.setTimeout(()=>done(false),15000);
  worker.onmessage=({data})=>{clearTimeout(deadline);done(data.kind==="ready");};
  worker.onerror=()=>{clearTimeout(deadline);done(false);};
  worker.postMessage({kind:"init",prepareMouth:true});
  return {worker,ready,dispose(){
    clearTimeout(deadline);controller.abort();worker.terminate();done(false);
  }};
}

type LocalOffer={pc:RTCPeerConnection;channel:RTCDataChannel;sender:RTCRtpSender};
export class DeskLaunch {
  private pending?:LocalOffer;
  private attempted=false;
  private expiry=0;
  readonly mark:Mark;
  readonly fail:()=>void;
  readonly baseline:boolean;
  constructor(mark:Mark, fail:()=>void, baseline=false){
    this.mark=mark;this.fail=fail;this.baseline=baseline;
  }
  clear(){
    this.attempted=false;
    window.clearTimeout(this.expiry);
    const old=this.pending;
    this.pending=undefined;
    old?.pc.close();
  }
  approach(){
    if(this.baseline || this.attempted || document.hidden || !window.RTCPeerConnection)return;
    this.attempted=true;
    let pc:RTCPeerConnection|undefined;
    try{
      pc=new RTCPeerConnection({iceServers:[]});
      if(!pc.addTransceiver){pc.close();return;}
      const sender=pc.addTransceiver("audio",{direction:"sendrecv"}).sender;
      const channel=pc.createDataChannel("oai-events");
      const local=this.pending={pc,sender,channel};
      const discard=()=>{
        if(this.pending===local){this.pending=undefined;local.pc.close();}
      };
      this.expiry=window.setTimeout(discard,3500);
      void pc.createOffer().then(offer=>{
        if(this.pending===local)return local.pc.setLocalDescription(offer);
      }).catch(discard);
    }catch{pc?.close();this.pending=undefined;}
  }
  // Use the existing negotiation path on a slow, stale or unsupported peer.
  take(){
    const local=this.pending;
    if(!local || document.hidden || local.pc.iceGatheringState!=="complete" ||
        local.pc.signalingState!=="have-local-offer" || !local.pc.localDescription?.sdp.includes("a=candidate:")){
      this.clear();return;
    }
    this.pending=undefined;
    this.clear();
    return local;
  }
}

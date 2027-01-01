import type { NuboKioskLanguage } from "./nubo-kiosk-language";

// One short, single-use trial session. No microphone, face, or previous guest
// state is available here. Never renew this automatically on expiry.
export function prepareTrialDesk(ctx:AudioContext,language:NuboKioskLanguage,
  gather:(pc:RTCPeerConnection,signal:AbortSignal)=>Promise<void>,status:(s:string)=>void,shortCue=false,selected=false){
  const ac=new AbortController();
  const pc=new RTCPeerConnection();
  const silence=ctx.createMediaStreamDestination().stream;
  const sender=pc.addTrack(silence.getAudioTracks()[0],silence);
  const channel=pc.createDataChannel("oai-events");
  let remote:MediaStream|undefined, handle:string|null=null;
  let taken=false, disposed=false, started=false;
  let release!:(b:boolean)=>void;
  const ready=new Promise<boolean>(resolve=>{release=resolve});
  const deadline=window.setTimeout(close,40000);
  const setup=window.setTimeout(close,8500);
  const hide=()=>{if(document.hidden)close()};
  document.addEventListener("visibilitychange",hide);
  function clean(){
    clearTimeout(deadline);clearTimeout(setup);
    document.removeEventListener("visibilitychange",hide);
    silence.getTracks().forEach(t=>t.stop());
  }
  function close(){
    if(disposed)return;
    disposed=true;ac.abort();clean();release(false);
    channel.close();pc.close();
    if(!taken)status("一般直連待命");
  }
  pc.ontrack=e=>{remote=new MediaStream([e.track])};
  pc.onconnectionstatechange=()=>{if(["failed","disconnected","closed"].includes(pc.connectionState))close()};
  channel.onclose=channel.onerror=close;
  channel.onmessage=({data})=>{
    try{
      const e=JSON.parse(data);
      if(e.type==="session.started"){
        started=true;clearTimeout(setup);release(true);
        if(!taken)status("快速直連就緒");
      }else if(["error","session.error","session.closed","session.output_transcript.delta","response.event"].includes(e.type))close();
    }catch{close()}
  };
  const signal=ac.signal;
  async function start(){
    await pc.setLocalDescription(await pc.createOffer());
    await gather(pc,signal);
    const res=await fetch("/api/web-voice",{method:"POST",cache:"no-store",redirect:"error",signal,
      headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1","X-Nubo-Desk-Trial":typeof location!=="undefined"&&location.pathname==="/jj1"?"sci3":"1",
        "X-Nubo-Desk-Speaker":"live-v2","X-Nubo-Prepare":shortCue?"desk-d":"desk-c",
        ...(shortCue&&selected?{"X-Nubo-Selected-Language":language}:{})},
      body:JSON.stringify({sdp:pc.localDescription?.sdp,language})});
    if(!res.ok)throw Error("unavailable");
    handle=res.headers.get("X-Nubo-Call-Language");
    await pc.setRemoteDescription({type:"answer",sdp:await res.text()});
  }
  void start().catch(close);
  return {close,language,shortCue,selected,async claim(track:MediaStreamTrack,abort:AbortSignal){
    if(taken||disposed||abort.aborted)return;
    taken=true;
    abort.addEventListener("abort",close,{once:true});
    try{
      if(!started && !await ready)return;
      if(disposed||document.hidden||!remote?.active||channel.readyState!=="open")throw Error();
      await sender.replaceTrack(track);
      if(disposed||abort.aborted||channel.readyState!=="open")throw Error();
      clean();
      pc.onconnectionstatechange=null;
      channel.onmessage=channel.onerror=channel.onclose=null;
      abort.removeEventListener("abort",close);
      return {pc,channel,remote,handle,shortCue};
    }catch{close();return}
  }};
}

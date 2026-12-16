import { loadWelcome } from "./nubo-call-tones.ts";
import { NUBO_KIOSK_GREETINGS, type NuboKioskLanguage } from "./nubo-kiosk-language.ts";

export type OpeningMode = "local" | "guest" | "cloud";
type Options = {
  language: NuboKioskLanguage;
  short: boolean;
  deskSpeaker?: {player:HTMLAudioElement; release:()=>void};
  autoWake: boolean;
  signal: AbortSignal;
  level: (value: number) => void;
  caption: (text: string) => void;
  failure: (message: string) => void;
};

// Preload only static assets, never request a microphone or open a cloud
// session for this. One worklet module per mounted Live console.
export function prepareInstantAudio() {
  try {
    const ctx = new AudioContext({latencyHint:"interactive"});
    if (!ctx.audioWorklet || !window.AudioWorkletNode) {
      void ctx.close().catch(()=>{});
      return;
    }
    const moduleReady = ctx.audioWorklet.addModule("/nubo-live-opening-v22.js")
      .then(()=>true,()=>false);
    return {ctx, moduleReady};
  } catch { return; }
}
export type InstantAudio = NonNullable<ReturnType<typeof prepareInstantAudio>>;

// All five approved recordings share the same English "Hello", followed
// by silence from 0.61 to 0.90 s. Don't speak a Mandarin intro for Tâi-gí.
export function preloadInstantAudio(language:NuboKioskLanguage) {
  return loadWelcome(language === "nan" ? "zh" : language);
}

export async function openInstantAudio(audio:InstantAudio, outgoing:MediaStream, options:Options) {
  const {ctx, moduleReady} = audio;
  const {signal, autoWake, language, short} = options;
  let stopped=false, voiced=false, armed=false, playing=false;
  let armTime=0, frame=0;
  let input:MediaStreamAudioSourceNode|undefined;
  let bridge:AudioWorkletNode|undefined;
  let dest:MediaStreamAudioDestinationNode|undefined;
  let sound:AudioBufferSourceNode|undefined;
  let monitor:AnalyserNode|undefined;
  let buffer:AudioBuffer|undefined;
  // For face wake only, the call's <audio> is the sole output. The local
  // welcome stream is distinct from the microphone stream sent to the peer.
  const desk = options.deskSpeaker;
  let speaker:MediaStreamAudioDestinationNode|undefined;
  let confirmed=false;
  let settle:((ok:boolean)=>void)|undefined;
  let deadline:number|undefined;
  function releaseDeskPlayer() {
    if (!desk || !speaker) return;
    const output=speaker;
    speaker=undefined;
    if (desk.player.srcObject===output.stream) {
      desk.player.pause();
      desk.player.srcObject=null;
    }
    output.stream.getTracks().forEach(track=>track.stop());
    if (!stopped && !signal.aborted) desk.release();
  }
  // A failed or cold download does not delay a call or suppress the cloud greeting.
  void preloadInstantAudio(language).then(clip=>{ if(!stopped) buffer=clip; },()=>{});
  function stopSound() {
    if(!playing) return;
    playing=false;
    clearTimeout(deadline);
    settle?.(false);
    settle=undefined;
    bridge?.port.postMessage("greeted");
    cancelAnimationFrame(frame);
    if(sound) {
      sound.onended=null;
      try { sound.stop(); } catch { /* already ended */ }
      sound.disconnect();
    }
    monitor?.disconnect();
    releaseDeskPlayer();
    if (!desk || confirmed) {
      options.level(0);
      options.caption("");
    }
  }
  function stop() {
    if(stopped) return;
    stopped=true;
    stopSound();
    input?.disconnect();
    if(bridge) {
      bridge.onprocessorerror=null;
      bridge.port.onmessage=null;
      bridge.port.postMessage("stop");
      bridge.port.close();
      bridge.disconnect();
    }
    dest?.stream.getTracks().forEach(track=>track.stop());
    buffer=undefined;
    signal.removeEventListener("abort",stop);
    ctx.removeEventListener("statechange",checkState);
  }
  function checkState() {
    if(!stopped && !signal.aborted && ctx.state!=="running") options.failure("收音暫停，請重新撥打。");
  }
  function arm() {
    if(armed || stopped) return;
    armed=true;
    armTime=performance.now();
    bridge?.port.postMessage("arm");
  }
  function play():boolean|Promise<boolean> {
    if (!buffer || stopped || signal.aborted || ctx.state!=="running" || document.hidden || voiced) return false;
    try {
      const source=sound=ctx.createBufferSource();
      source.buffer=buffer;
      const meter=monitor=ctx.createAnalyser();
      meter.fftSize=1024;
      const samples=new Float32Array(meter.fftSize);
      source.connect(meter);
      source.onended=stopSound;
      const duration=short ? .74 : buffer.duration;
      const label=short ? "Hello" : NUBO_KIOSK_GREETINGS[language];
      playing=true;
      function start() {
        if (!playing || signal.aborted || stopped || voiced) return stopSound();
        const started=ctx.currentTime;
        const at=desk?.player.currentTime ?? 0;
        source.start(0,0,duration);
        if (!desk) options.caption(label);
        const measure=()=>{
          if(!playing) return;
          meter.getFloatTimeDomainData(samples);
          let energy=0;
          for(const x of samples) energy+=x*x;
          const level=Math.sqrt(energy/samples.length);
          if (desk) {
            const p=desk.player;
            if (p.paused || p.muted || !p.volume || !speaker ||
                p.srcObject!==speaker.stream || !speaker.stream.active) return stopSound();
            if (!confirmed && p.readyState>=2 && p.currentTime>at && level>.005) {
              confirmed=true;
              clearTimeout(deadline);
              options.caption(label);
              settle?.(true);
              settle=undefined;
            }
          }
          if (!desk || confirmed) options.level(level);
          if(ctx.currentTime-started>duration+.15) return stopSound();
          frame=requestAnimationFrame(measure);
        };
        measure();
      }
      if (!desk) {
        meter.connect(ctx.destination);
        start();
        return true;
      }
      const result=new Promise<boolean>(resolve=>{settle=resolve;});
      speaker=ctx.createMediaStreamDestination();
      meter.connect(speaker);
      const player=desk.player;
      player.srcObject=speaker.stream;
      // Fall back to the existing proactive greeting before sending an
      // offer. Never leave a late play() alive alongside the cloud greeting.
      deadline=window.setTimeout(stopSound,360);
      void player.play().then(start).catch(stopSound);
      return result;
    } catch {
      stopSound();
      return false;
    }
  }
  try {
    const ready=await Promise.race([
      Promise.all([moduleReady,ctx.resume()]).then(([ok])=>ok),
      new Promise<false>(resolve=>window.setTimeout(()=>resolve(false),140)),
    ]);
    if(!ready || signal.aborted || ctx.state!=="running") return;
    input=ctx.createMediaStreamSource(outgoing);
    dest=ctx.createMediaStreamDestination();
    bridge=new AudioWorkletNode(ctx,"nubo-live-opening",{
      numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:"explicit",
    });
    bridge.onprocessorerror=()=>{ if(!stopped) options.failure("收音中斷，請重新撥打。"); };
    bridge.port.onmessage=({data})=>{
      if(stopped || signal.aborted) return;
      if(data==="speech") { voiced=true; stopSound(); }
      if(data==="overflow") options.failure("連線較慢，請再撥一次並重說需求。");
    };
    input.connect(bridge).connect(dest);
    ctx.addEventListener("statechange",checkState);
    signal.addEventListener("abort",stop,{once:true});
    if(autoWake) arm();
    return {
      stream:dest.stream,
      stop,
      interrupt:stopSound,
      usingDeskPlayer:()=>!!speaker,
      accepted:()=>bridge?.port.postMessage("ready"),
      async select():Promise<OpeningMode> {
        if(!autoWake) return buffer && ctx.state==="running" ? "local" : "cloud";
        // The guest may continue in one breath. Count WebRTC preparation
        // toward the speech check, never add a full extra pause after ICE.
        const left=160-(performance.now()-armTime);
        if(left>0) await new Promise(resolve=>window.setTimeout(resolve,left));
        if(stopped || signal.aborted) return "cloud";
        if(voiced) return "guest";
        const started=await play();
        return voiced ? "guest" : started ? "local" : "cloud";
      },
      afterRings(mode:OpeningMode) {
        if(stopped || autoWake) return;
        arm();
        // Media is already negotiated. A rendering fault must not end a call.
        if(mode==="local") play();
      },
    };
  } catch { stop(); return; }
}

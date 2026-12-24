import { loadWelcome } from "./nubo-call-tones.ts";
import { NUBO_KIOSK_GREETINGS, type NuboKioskLanguage } from "./nubo-kiosk-language.ts";

export type OpeningMode = "local" | "guest" | "cloud";
type Options = {
  language: NuboKioskLanguage;
  roomCall: boolean;
  liveWelcome?: boolean;
  rapid?: boolean;
  selectedLanguage?: boolean;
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

// There is no local Tâi-gí recording. The Mandarin clip starts in English.
export function preloadInstantAudio(language:NuboKioskLanguage) {
  return language === "nan" ? Promise.resolve(undefined) : loadWelcome(language);
}

export async function openInstantAudio(audio:InstantAudio, outgoing:MediaStream|undefined, options:Options) {
  const {ctx, moduleReady} = audio;
  const {signal, autoWake, language, roomCall} = options;
  let stopped=false, voiced=false, armed=false, playing=false;
  const deskWake=autoWake && !roomCall;
  let rendered=false, candidate=false;
  let armTime=0, frame=0;
  let input:MediaStreamAudioSourceNode|undefined;
  let bridge:AudioWorkletNode|undefined;
  let dest:MediaStreamAudioDestinationNode|undefined;
  let sound:AudioBufferSourceNode|undefined;
  let monitor:AnalyserNode|undefined;
  let buffer:AudioBuffer|undefined;
  // Face wake shares the Live voice and output track with every later turn.
  // Keep the input worklet for speech that starts during WebRTC negotiation.
  // Room calls use the same remote track for the welcome and conversation.
  if (!roomCall && !options.liveWelcome && !options.selectedLanguage && language !== "nan") {
    void preloadInstantAudio(language).then(clip=>{ if(!stopped) buffer=clip; },()=>{});
  }
  function stopSound() {
    if(!playing) return;
    playing=false;
    bridge?.port.postMessage("greeted");
    cancelAnimationFrame(frame);
    if(sound) {
      sound.onended=null;
      try { sound.stop(); } catch { /* already ended */ }
      sound.disconnect();
    }
    monitor?.disconnect();
    options.level(0);
    options.caption("");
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
  function play():boolean {
    if (!buffer || stopped || signal.aborted || ctx.state!=="running" || document.hidden || voiced) return false;
    try {
      const source=sound=ctx.createBufferSource();
      source.buffer=buffer;
      const meter=monitor=ctx.createAnalyser();
      meter.fftSize=1024;
      const samples=new Float32Array(meter.fftSize);
      source.connect(meter);
      source.onended=stopSound;
      const duration=buffer.duration;
      const label=NUBO_KIOSK_GREETINGS[language];
      playing=true;
      meter.connect(ctx.destination);
      const started=ctx.currentTime;
      source.start(0,0,duration);
      if(!options.rapid) options.caption(label);
      const measure=()=>{
        if(!playing) return;
        meter.getFloatTimeDomainData(samples);
        let energy=0;
        for(const x of samples) energy+=x*x;
        const level=Math.sqrt(energy/samples.length);
        if(deskWake && !rendered && ctx.currentTime>started && level>.005){
          rendered=true;
          if(options.rapid) options.caption(label);
        }
        options.level(level);
        if(ctx.currentTime-started>duration+.15) return stopSound();
        frame=requestAnimationFrame(measure);
      };
      measure();
      return true;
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
    if(outgoing) input=ctx.createMediaStreamSource(outgoing);
    dest=ctx.createMediaStreamDestination();
    bridge=new AudioWorkletNode(ctx,"nubo-live-opening",{
      processorOptions:{deskWake},
      numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:"explicit",
    });
    bridge.onprocessorerror=()=>{ if(!stopped) options.failure("收音中斷，請重新撥打。"); };
    bridge.port.onmessage=({data})=>{
      if(stopped || signal.aborted) return;
      if(data==="candidate")candidate=true;
      if(data==="speech") { voiced=true; stopSound(); }
      if(data==="overflow") options.failure("連線較慢，請再撥一次並重說需求。");
    };
    input?.connect(bridge);
    bridge.connect(dest);
    ctx.addEventListener("statechange",checkState);
    signal.addEventListener("abort",stop,{once:true});
    if(autoWake) arm();
    return {
      stream:dest.stream,
      connectGuarded(stream:MediaStream){
        if(input || !bridge || stopped || signal.aborted) return;
        input=ctx.createMediaStreamSource(stream);
        input.connect(bridge);
      },
      stop,
      interrupt:stopSound,
      accepted:()=>bridge?.port.postMessage("ready"),
      async select():Promise<OpeningMode> {
        // A short burst of energy is not a confirmed guest turn. Keep the
        // wake buffer intact and let Live yield to an actual request.
        if(roomCall) return "cloud";
        // Explicit language choices retain a live opening. Never talk over buffered speech.
        if(options.liveWelcome) return !deskWake && voiced ? "guest" : "cloud";
        if(!autoWake) return buffer && ctx.state==="running" ? "local" : "cloud";
        // The guest may continue in one breath. Count WebRTC preparation
        // toward the speech check, never add a full extra pause after ICE.
        const left=(options.rapid ? 0 : 160)-(performance.now()-armTime);
        if(left>0) await new Promise(resolve=>window.setTimeout(resolve,left));
        if(stopped || signal.aborted) return "cloud";
        // A microphone energy cue alone must never put the desk session
        // into listen-only mode. Live receives the buffered guest request.
        // If speech was already starting, let a sustained turn win before
        // the first syllable of the clip. Silence pays no additional delay.
        if(candidate && !voiced && !stopped && !signal.aborted){
          const remaining=300-(performance.now()-armTime);
          if(remaining>0)await new Promise(resolve=>window.setTimeout(resolve,remaining));
        }
        if(voiced || !play()) return "cloud";
        // start() schedules playback but does not establish that samples
        // reached the graph. Check in parallel with ICE, bounded on WebView.
        const until=performance.now()+220;
        while(playing && !rendered && !stopped && !signal.aborted && performance.now()<until){
          await new Promise(resolve=>window.setTimeout(resolve,12));
        }
        if(rendered) return "local";
        stopSound(); // discard a late source before enabling the Live welcome
        return "cloud";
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

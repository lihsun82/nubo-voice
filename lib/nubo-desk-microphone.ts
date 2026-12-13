import { DeskSpeech, preRollMs, type GateStatus } from "./nubo-desk-speech.ts";

// The original microphone track is never attached to RTCPeerConnection in
// either guarded mode. Only delayed, gated audio leaves the local graph.
export class DeskMicrophone {
  readonly speech: DeskSpeech;
  private context: AudioContext | null = null;
  private stopAudio?: () => void;
  private status?: GateStatus;
  private notify: (status:GateStatus)=>void;
  private update?:()=>void;
  constructor(speech:DeskSpeech, notify:(status:GateStatus)=>void) {
    this.speech=speech;
    this.notify=notify;
  }

  resume() { void this.context?.resume().catch(()=>{}); }

  hold(down:boolean) {
    if(down) this.resume();
    this.speech.press(down,performance.now());
    this.update?.();
  }

  attach(stream:MediaStream) {
    const context=this.context=new AudioContext({latencyHint:"interactive"});
    const input=context.createMediaStreamSource(stream);
    const analyser=context.createAnalyser();
    analyser.fftSize=2048;
    const samples=new Float32Array(analyser.fftSize);
    const delay=context.createDelay(1);
    delay.delayTime.value=preRollMs/1000;
    const gate=context.createGain();
    gate.gain.value=0;
    // Explicit push-to-talk must not transmit the preceding 240ms.
    const manual=context.createGain();
    manual.gain.value=0;
    const dest=context.createMediaStreamDestination();
    input.connect(manual).connect(dest);
    input.connect(analyser);
    input.connect(delay).connect(gate).connect(dest);
    let tail=-Infinity;
    const tick=()=>{
      if(this.context!==context) return;
      analyser.getFloatTimeDomainData(samples);
      let power=0;
      for (const x of samples) power+=x*x;
      const status=context.state==="running"
        ? this.speech.sample(Math.sqrt(power/samples.length),performance.now()) : "suspended";
      const t=context.currentTime;
      // Each path expires on the audio clock even if the main thread stalls.
      manual.gain.cancelScheduledValues(t);
      manual.gain.setTargetAtTime(status==="held"?1:0,t,.003);
      if(status==="held") manual.gain.setTargetAtTime(0,t+.13,.004);
      if(status==="passing") tail=t+preRollMs/1000+.045;
      else if(status!=="ready") tail=-Infinity;
      const allowed=tail>t;
      gate.gain.cancelScheduledValues(t);
      gate.gain.setTargetAtTime(allowed?1:0,t,.003);
      if(allowed) gate.gain.setTargetAtTime(0,tail,.004);
      if(status!==this.status) { this.status=status; this.notify(status); }
    };
    this.update=tick;
    const id=window.setInterval(tick,30);
    this.stopAudio=()=>{
      window.clearInterval(id);
      dest.stream.getTracks().forEach(track=>track.stop());
      for(const node of [input,analyser,gate,manual,delay,dest]) node.disconnect();
    };
    this.resume();
    tick();
    return dest.stream;
  }
  stop() {
    this.stopAudio?.();
    this.stopAudio=this.update=undefined;
    const ctx=this.context;
    this.context=null;
    if(ctx) void ctx.close().catch(()=>{});
  }
}

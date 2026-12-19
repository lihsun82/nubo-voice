import type {DeskFloor} from "./nubo-desk-turn.ts";
import { DeskSpeech, preRollMs, type GateStatus } from "./nubo-desk-speech.ts";

// The original microphone track is never attached to RTCPeerConnection in
// either guarded mode. Only delayed, gated audio leaves the local graph.
export class DeskMicrophone {
  readonly speech: DeskSpeech;
  floor?:DeskFloor;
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
    if(this.speech.mode==="smart") this.floor?.press(down);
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
    let from=Infinity, through=-Infinity, manualEnd=-Infinity;
    let lastGrant=-Infinity, cutoff=-Infinity;
    const tick=()=>{
      if(this.context!==context) return;
      analyser.getFloatTimeDomainData(samples);
      let power=0;
      for (const x of samples) power+=x*x;
      const rms=Math.sqrt(power/samples.length), now=performance.now();
      const status=context.state==="running"
        ? this.speech.sample(rms,now) : "suspended";
      const manualVoice=status==="held" && rms>=.006;
      this.floor?.sample(status==="passing",manualVoice || (status==="passing" && this.speech.voiceNow(now)));
      const held=status==="held";
      const t=context.currentTime;
      // Each path expires on the audio clock even if the main thread stalls.
      manual.gain.cancelScheduledValues(t);
      manual.gain.setValueAtTime(held?1:0,t);
      if(held)manual.gain.setValueAtTime(0,t+.12);

      // Assess sound now but open the delayed path only when the first
      // approved sample reaches it. No rolling pre-speech audio is released.
      const lag=preRollMs/1000;
      if(held)manualEnd=t+lag;
      const since=this.speech.admittedFrom();
      if(status==="passing" && Number.isFinite(since)) {
        if(since!==cutoff || now-lastGrant>100) {
          from=Math.max(manualEnd,t+lag-Math.min(preRollMs,now-since)/1000);
          cutoff=since;
        }
        lastGrant=now;
        through=t+lag;
      } else if(status!=="ready" || since!==cutoff) {
        // Loss, ambiguous tracking, a competing mouth, backgrounding,
        // or a manual press revoke even queued samples.
        through=cutoff=lastGrant=-Infinity;
        from=Infinity;
      }
      gate.gain.cancelScheduledValues(t);
      const start=Math.max(t,from);
      if(start<through) {
        if(start>t)gate.gain.setValueAtTime(0,t);
        gate.gain.setValueAtTime(1,start);
        gate.gain.setValueAtTime(0,through);
      } else gate.gain.setValueAtTime(0,t);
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
    this.floor?.close(); this.floor=undefined;
    this.stopAudio?.();
    this.stopAudio=this.update=undefined;
    const ctx=this.context;
    this.context=null;
    if(ctx) void ctx.close().catch(()=>{});
  }
}

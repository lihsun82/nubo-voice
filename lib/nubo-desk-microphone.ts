import {DeskVisualLamps} from "./desk-visual-lamps.ts";
import {Cam221} from "./desk-cam221.ts";
import {LockedVision} from "./desk-vision22.ts";
import {DeskContinuity} from "./nubo-desk-continuity.ts";
import {VisionSpeech} from "./nubo-desk-vision.ts";
import type {DeskFloor} from "./nubo-desk-turn.ts";
import { DeskSpeech, preRollMs, type DeskFace, type GateStatus } from "./nubo-desk-speech.ts";

// The original microphone track is never attached to RTCPeerConnection in
// either guarded mode. Only delayed, gated audio leaves the local graph.
export class DeskMicrophone {
  camReport?:(note:string)=>void;
  private cam?:Cam221;
  private startCam?:()=>void;
  beginCam(){this.startCam?.();}
  readonly continuity?:DeskContinuity;
  onlyContinuation=false;
  speech: DeskSpeech;
  relay=false;
  mask=false;
  replyFix=false;
  assist=false;
  independent=false;
  readonly tracking=new DeskVisualLamps();
  lamps(t:number){return this.independent?this.tracking.read(t):[this.seenFace,this.seenEyes,this.seenLip].map(at=>t>=at && t-at<450);}
  private seenFace=-Infinity;
  private seenEyes=-Infinity;
  private seenLip=-Infinity;
  private lastAudio=-Infinity;
  private outgoing=-Infinity;
  private route="";
  visual(face:boolean,eyes:boolean,t:number){
    this.seenFace=face?t:-Infinity;
    this.seenEyes=eyes?t:-Infinity;
  }
  signals(t:number){
    return [(t-this.seenFace<450?"🟢":"🔴")+"臉部",(t-this.seenEyes<450?"🟢":"🔴")+"雙眼",
      (t-this.seenLip<450?"🟢":"⚪")+"嘴型同步",t-this.lastAudio<400?"有聲音":"安靜",
      this.cam?.guarded?"聲紋已建立":"聲紋未就緒",t-this.outgoing<280?this.route:"未放行"].join(" · ");
  }
  onTransfer?:()=>void;
  private restart?:()=>void;
  private peer?:{face:DeskFace;at:number;count:number};
  private missing=0;
  private previousFrame=-Infinity;
  observePair(faces:DeskFace[],t:number,now:number){
    const fresh=t>this.previousFrame && t<=now+10 && now-t<=500;
    if(!fresh || t-this.previousFrame>450){this.peer=undefined;this.missing=0;}
    if(fresh)this.previousFrame=t;
    if(this.speech instanceof LockedVision)this.speech.pairedTurn=!!this.cam?.guarded;
    const guest=this.speech.observe(faces,t,now);
    const same=(a:DeskFace,b:DeskFace)=>Math.hypot(a.cx-b.cx,a.cy-b.cy)<.115 &&
      Math.abs(Math.log(a.width/b.width))<.45;
    const peer=this.peer;
    if(guest){
      this.missing=0;
      const other=faces.length===2?faces.find(f=>f!==guest):undefined;
      if(other && other.width>=.1 && other.height>=.12){
        this.peer={face:other,at:t,count:peer&&same(peer.face,other)?peer.count+1:1};
      }else if(!peer || t-peer.at>320 || faces.length>2)this.peer=undefined;
      return {guest,changed:false,pending:false};
    }
    const next=faces[0];
    if(!fresh || !peer || faces.length!==1 || !same(peer.face,next) ||
       next.width<.10 || next.height<.12 || !(this.speech instanceof LockedVision)){
      if(!faces.length || !fresh || (peer && t-peer.at>420))this.peer=undefined;
      this.missing=0;
      return {guest:null,changed:false,pending:false};
    }
    this.peer={face:next,at:t,count:peer.count+1};
    if(++this.missing<3 || this.peer.count<4)return {guest:null,changed:false,pending:true};
    // Only the person observed beside the original guest may take this turn.
    const replacement=new LockedVision([peer.face],this.speech.tuning.sensitivity);
    replacement.seedPeer(peer.face);
    replacement.observe([peer.face],peer.at,now);
    const chosen=replacement.observe([next],t,now);
    if(!chosen)return {guest:null,changed:false,pending:false};
    this.speech.press(false,now);this.floor?.press(false);
    this.continuity?.reset();this.speech=replacement;
    this.peer=undefined;this.missing=0;
    this.tracking.reset();
    this.seenLip=this.outgoing=-Infinity;this.restart?.();this.onTransfer?.();
    this.camReport?.("已換主講者 · 請直接說話");
    return {guest:chosen,changed:true,pending:false};
  }
  floor?:DeskFloor;
  // Optional local display. Borrowed buffer, valid only during this tick.
  onMeter?:(wave:Float32Array, rms:number, open:boolean, status:GateStatus)=>void;
  private context: AudioContext | null = null;
  private stopAudio?: () => void;
  private status?: GateStatus;
  private notify: (status:GateStatus)=>void;
  private update?:()=>void;
  constructor(speech:DeskSpeech, notify:(status:GateStatus)=>void, protect=false) {
    if(protect&&speech instanceof VisionSpeech&&speech.tuning.mode==="vision")
      this.continuity=new DeskContinuity(speech.tuning.sensitivity==="noisy");
    this.speech=speech;
    this.notify=notify;
  }

  resume() { void this.context?.resume().catch(()=>{}); }

  hold(down:boolean) {
    if(this.speech.mode==="smart") this.floor?.press(down);
    this.continuity?.reset();
    if(down){this.resume();this.beginCam();}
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
    if(this.camReport && this.speech instanceof LockedVision){
      const notifyCam=this.camReport;
      const report=(note:string)=>notifyCam(this.cam?.failed?"":note);
      const start=()=>{
        this.startCam=undefined;
        if(this.context!==context)return;
        const cam=this.cam=new Cam221(context,input,dest,report,this.relay,this.mask);
        void cam.start();
      };
      this.startCam=start;
      // Fallback only for devices without playback statistics, after a guest press.
    }
    input.connect(manual).connect(dest);
    input.connect(analyser);
    input.connect(delay).connect(gate).connect(dest);
    let tail=-Infinity,manualEnd=-Infinity;
    let held=false,eyeTail=false;
    if(this.relay)this.restart=()=>{
      const t=context.currentTime;
      tail=-Infinity;eyeTail=false;manualEnd=t+preRollMs/1000;
      for(const g of [gate,manual]){g.gain.cancelScheduledValues(t);g.gain.setTargetAtTime(0,t,.003);}
      this.cam?.stop();this.cam=undefined;this.startCam=undefined;
      if(this.camReport){
        const cam=this.cam=new Cam221(context,input,dest,note=>this.camReport?.(this.cam?.failed?"":note),true,this.mask);
        void cam.start();
      }
    };
    const tick=()=>{
      if(this.context!==context) return;
      analyser.getFloatTimeDomainData(samples);
      let power=0;
      for (const x of samples) power+=x*x;
      const rms=Math.sqrt(power/samples.length), now=performance.now();
      const lock=this.speech instanceof LockedVision ? this.speech : undefined;
      const solo=this.assist && !!lock && !lock.grouped;
      const boost=solo && lock.tuning.sensitivity==="normal" && lock.eyeFresh(now);
      let status=context.state==="running"
        ? this.speech.sample(boost?rms*1.25:rms,now) : "suspended";
      const manualVoice=status==="held" && rms>=.006;
      if(this.independent && this.cam?.failed){
        this.cam=undefined;this.continuity?.reset();tail=-Infinity;
      }else if(this.cam?.failed){
        this.cam=undefined;this.camReport=undefined;this.relay=false;this.mask=false;this.continuity?.reset();
        tail=-Infinity;manualEnd=context.currentTime+preRollMs/1000;
      }
      const enrolled=!solo && !!this.cam?.guarded;
      const verified=this.replyFix && enrolled && !!this.cam?.sending &&
        status!=="waiting" && status!=="held" && status!=="suspended";
      const confirmed=this.floor?.sample(verified || (!enrolled && status==="passing"),
        manualVoice || verified || (!enrolled && status==="passing" && this.speech.voiceNow(now)),
        this.speech.canInterrupt(now)) ?? true;
      if(lock && this.camReport){
        const lip=status==="passing" && this.speech.voiceNow(now) &&
          (lock.evidence==="高" || ((this.relay || !lock.grouped) && lock.evidence==="中"));
        if(!this.independent && lip)this.seenLip=now;
        if(rms>.008)this.lastAudio=now;
        this.cam?.tick(now,status!=="waiting" && status!=="suspended",lock.eyeFresh(now),
          lock.grouped,lip,status==="held",(!solo || !this.cam.guarded) && confirmed && (status!=="ambiguous" || (this.mask && enrolled)),rms);
        if(!solo && status!=="held" && this.cam?.guarded){
          status=this.cam.sending?"passing":status==="passing"?"ready":status;
        }else if(lock.grouped && status==="passing" && (!lip || (this.independent && !this.cam && lock.evidence!=="高")))status="ambiguous";
      }else if(lock) status=lock.fallback(status,samples,context.sampleRate,rms,now,confirmed);
      held=status==="held";
      const t=context.currentTime;
      // Each path expires on the audio clock even if the main thread stalls.
      manual.gain.cancelScheduledValues(t);
      manual.gain.setTargetAtTime(status==="held"?1:0,t,.003);
      if(status==="held") manual.gain.setTargetAtTime(0,t+.13,.004);
      if (eyeTail && lock && !lock.eyePassing && status!=="passing" && !lock.eyeFresh(now)) tail=-Infinity;
      if (status==="passing") eyeTail=!!lock?.eyePassing;
      if(!confirmed || (this.assist && this.cam?.guarded && !solo) || (this.assist && lock?.grouped && status!=="passing")) tail=-Infinity;
      else if(status==="passing") tail=t+preRollMs/1000+.045;
      else if(status!=="ready") tail=-Infinity;
      // Avoid playing the final syllable twice when the manual path
      // hands back to the delayed lip-gated track.
      if(held) manualEnd=t+preRollMs/1000;
      // Never mint a new turn, open while the assistant is speaking, or
      // extend the original audio tail on the strength of eye tracking.
      const strong=!lock?.eyePassing&&confirmed&&status==="passing"&&this.speech.canInterrupt(now)&&
        this.speech.voiceNow(now)&&this.speech instanceof VisionSpeech&&this.speech.evidence==="高";
      const eligible=confirmed&&(status==="passing"||status==="ready"||status==="unavailable")&&t>=manualEnd;
      const extra=this.camReport ? false : this.continuity?.sample(samples,context.sampleRate,rms,now,strong,eligible)??false;
      this.onlyContinuation=extra&&tail<=t;
      const allowed=(solo || !this.cam?.guarded) && (tail>t || extra) && t>=manualEnd;
      gate.gain.cancelScheduledValues(t);
      gate.gain.setTargetAtTime(allowed?1:0,t,.003);
      if(allowed) gate.gain.setTargetAtTime(0,lock && extra ? Math.max(t+.08,tail) : tail,.004);
      if(this.mask && (allowed || held || this.cam?.sending)){
        this.outgoing=now;
        this.route=held?"手動放行":this.cam?.sending?"聲紋放行":"嘴型放行";
      }
      const shown=extra?"passing":status==="passing" && !confirmed ? "ready" : status;
      if(this.onMeter) {
        try {this.onMeter(samples,rms,allowed||held||(verified&&confirmed),shown);}
        catch { this.onMeter=undefined; } // a failed display cannot stop a call
      }
      if(shown!==this.status) { this.status=shown; this.notify(shown); }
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
    this.tracking.reset();
    this.continuity?.reset();
    this.restart=undefined;this.startCam=undefined;this.cam?.stop();this.cam=undefined;
    this.floor?.close(); this.floor=undefined;
    this.onMeter=undefined;
    this.stopAudio?.();
    this.stopAudio=this.update=undefined;
    const ctx=this.context;
    this.context=null;
    if(ctx) void ctx.close().catch(()=>{});
  }
}

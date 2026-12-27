import { VisionSpeech, type Tracked, type Tuning } from "./nubo-desk-vision.ts";
import type { GateStatus } from "./nubo-desk-speech.ts";
import { periodic } from "./nubo-desk-continuity.ts";

const cost=(a:Tracked,b:Tracked)=>Math.hypot(a.cx-b.cx,a.cy-b.cy)+.1*Math.abs(Math.log(a.width/b.width));

// Session-only geometry. A disappearing neighbour must not inherit the call.
export class LockedVision extends VisionSpeech {
  private owner?:Tracked;
  private rivals:Tracked[]=[];
  private soloSince=Infinity;
  private frame=-Infinity;
  private eyeAt=-Infinity;
  private lastCrowd=-Infinity;
  private pitch=0;
  private learned=0;
  private lastLearn=-Infinity;
  private onset=0;
  private voiced=-Infinity;
  private floorRms=.003;
  private eyeOpen=false;
  private moving=-Infinity;
  private crowd=false;
  constructor(initial:Tracked[],sensitivity:Tuning["sensitivity"]){
    super(initial.slice(0,1),{mode:"vision",sensitivity,suppress:true});
    this.owner=initial[0];
    this.rivals=initial.slice(1);
  }
  seedPeer(face:Tracked){this.seedTracked(face);}
  private resetVoice(){
    this.onset=this.pitch=this.learned=0;
    this.voiced=this.eyeAt=this.lastLearn=-Infinity;
    this.eyeOpen=false;
    this.soloSince=Infinity;
  }
  override observe(faces:Tracked[],t:number,now:number){
    const owner=this.owner;
    const ranked=owner?faces.map(f=>({f,d:cost(f,owner)})).sort((a,b)=>a.d-b.d):[];
    const best=ranked[0];
    const contested=owner && best && (best.d>Math.min(.155,owner.width*.42+.025) ||
      (ranked[1] && ranked[1].d-best.d<.055) ||
      this.rivals.some(r=>cost(best.f,r)+.015<best.d));
    const fresh=t>this.frame && t<=now+10 && now-t<=500;
    const selected=super.observe(!fresh || contested || (!owner && faces.length>1)?[]:faces,t,now);
    this.crowd=faces.length>1;
    if(this.crowd)this.lastCrowd=t;
    if(!selected || this.crowd || t-this.frame>360)this.resetVoice();
    if(fresh)this.frame=t;
    if(!selected){
      if (fresh && owner && faces.length===1 && best && best.d>.16) this.rivals=faces.slice();
      return null;
    }
    if(owner && Number.isFinite(owner.gap) && Number.isFinite(selected.gap) &&
       Math.abs(owner.gap!-selected.gap!)>.015)this.moving=t;
    this.owner=selected;
    this.rivals=faces.filter(f=>f!==selected);
    return selected;
  }
  eyes(ok:boolean,t:number){
    if(!ok || this.crowd || t!==this.frame){
      this.soloSince=Infinity;this.eyeAt=-Infinity;this.onset=0;this.eyeOpen=false;
      return;
    }
    if(t-this.eyeAt>300)this.soloSince=t;
    this.eyeAt=t;
  }
  override canInterrupt(now:number){
    return (!this.crowd || this.evidence==="高") && super.canInterrupt(now);
  }
  // Called only after the normal playback/interrupt guard. Pitch is a weak
  // continuity cue, never speaker identification. No waveform is retained.
  fallback(status:GateStatus,wave:Float32Array,rate:number,rms:number,t:number,allowed:boolean):GateStatus{
    this.eyeOpen=false;
    if(!allowed || status==="held" || status==="suspended" || status==="waiting" || status==="ambiguous"){
      this.onset=0;this.voiced=-Infinity;
      return status;
    }
    if(this.crowd){
      if(status==="passing" && this.evidence==="高" && this.canInterrupt(t))return status;
      return rms>=.009 || status==="passing" ? "ambiguous" : status;
    }
    if(t-this.eyeAt>240 || t<this.eyeAt || t-this.lastCrowd<750 || !Number.isFinite(rms)){
      this.onset=0;return status;
    }
    if(rms<.01)this.floorRms=.93*this.floorRms+.07*rms;
    const threshold=Math.max(this.tuning.sensitivity==="noisy" ? .019 : .011,this.floorRms*3);
    const hz=rms>=threshold && rms<.24 ? this.frequency(wave,rate) : 0;
    if(status==="passing"){
      if(hz && this.evidence==="高" && this.canInterrupt(t)){
        this.pitch=this.learned ? .8*this.pitch+.2*hz : hz;
        this.lastLearn=t;this.learned++;
      }
      this.onset=0;
      return status;
    }
    const known=this.learned>=3 && t-this.lastLearn<8000;
    if(t-this.soloSince<320 || (!known && t-this.moving<380))return status;
    if(!hz || (known && Math.abs(hz/this.pitch-1)>.28)){
      if(t-this.voiced>85)this.onset=0;
      return hz && known ? "ambiguous" : status;
    }
    if(t-this.voiced>85)this.onset=0;
    this.voiced=t;
    if(++this.onset<(known?2:4))return status;
    this.eyeOpen=true;
    this.reason="單人眼部與語音訊號";
    return "passing";
  }
  protected frequency(wave:Float32Array,rate:number){return periodic(wave,rate);}
  get grouped(){return this.crowd;}
  eyeFresh(now:number){return !this.crowd && now-this.eyeAt<=240;}
  get eyePassing(){return this.eyeOpen;}
}

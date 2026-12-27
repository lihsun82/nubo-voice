import {DeskSpeech, type DeskFace, type GateStatus} from "./nubo-desk-speech.ts";

export type Tracked = DeskFace & {mouth?:[number,number][];profile?:number[]};
export type Tuning = {mode:"vision"|"original"; sensitivity:"soft"|"normal"|"noisy"; suppress:boolean};
export const defaults:Tuning={mode:"vision",sensitivity:"normal",suppress:true};
type Motion={t:number; amount:number; other:boolean};
type Energy={t:number; level:number};
const levelFactor={soft:1.42,normal:1,noisy:.72};
function shape(face:Tracked) {
  const v=face.profile;
  return v?.length===5 && v.every(x=>Number.isFinite(x)&&x>=0&&x<=1.25) ? v : undefined;
}
function change(a:number[],b:number[]){
  // Ignore isolated landmark jumps, even at the centre of the lip.
  return a.map((x,i)=>Math.abs(x-b[i])).sort((x,y)=>x-y)[2];
}

// Local temporal evidence, not a learned probability or an identity.
export class VisionSpeech extends DeskSpeech {
  override readonly vision = true;
  readonly tuning:Tuning;
  private motion:Motion[]=[];
  private energy:Energy[]=[];
  private last?:number[];
  private neighbour?:{cx:number;cy:number;v:number[]};
  private frameAt=-Infinity;
  private lastGood=-Infinity;
  private lastPass=-Infinity;
  private lastAudible=-Infinity;
  private background=0;
  private staticSince=-Infinity;
  private multiple=false;
  private inView=false;
  private usable=false;
  private allowInterrupt=false;
  private bridge=false;
  private shortMotion=-Infinity;
  private latestMove=-Infinity;
  pairedTurn=false;
  private competingAt=-Infinity;
  sync:number|null=null;
  evidence="待測";
  reason="等待人臉";
  constructor(faces:Tracked[],tuning:Tuning) {
    super("smart",faces);
    this.tuning=tuning;
  }
  private clearSignals(){
    this.background=0;this.staticSince=-Infinity;
    this.motion=[];this.energy=[];this.last=undefined;this.neighbour=undefined;
    this.shortMotion=this.latestMove=this.lastPass=this.competingAt=this.lastAudible=-Infinity;
    this.sync=null;this.evidence="待測";this.allowInterrupt=false;this.bridge=false;
  }
  override observe(faces:Tracked[],captured:number,now:number) {
    const selected=super.observe(faces,captured,now) as Tracked|null;
    const dt=captured-this.frameAt;
    if(!selected||dt>390||dt<=0) this.clearSignals();
    this.inView=!!selected;
    this.frameAt=captured;
    this.multiple=faces.length>1;
    const p=selected && shape(selected);
    this.usable=!!p;
    this.allowInterrupt=false;
    if(!selected||!p){
      this.last=undefined;this.neighbour=undefined;
      if(!selected||this.multiple||now-this.lastGood>220) this.clearSignals();
      return selected;
    }
    this.lastGood=captured;
    const secondary=faces.find(f=>f!==selected);
    const v=secondary&&shape(secondary);
    let other=false;
    if(secondary&&v&&this.neighbour &&
       Math.hypot(this.neighbour.cx-secondary.cx,this.neighbour.cy-secondary.cy)<.125)
      other=change(v,this.neighbour.v)>.024;
    if(other)this.competingAt=captured;
    this.neighbour=secondary&&v?{cx:secondary.cx,cy:secondary.cy,v}:undefined;
    if(this.last && dt<=300) {
      const amount=change(this.last,p);
      if(amount>=.009 && Math.max(p[2],this.last[2])>=.035){
        if(amount>=.024 || captured-this.shortMotion<235)this.latestMove=captured;
        this.shortMotion=captured;
      }
      this.motion.push({t:captured,amount,other});
      this.motion=this.motion.filter(m=>captured-m.t<780).slice(-18);
    }
    this.last=p;
    return selected;
  }
  override sample(rms:number,now:number):GateStatus {
    const opt=this.tuning, original=opt.mode==="original";
    const value=Number.isFinite(rms)&&rms>0?rms:0;
    const scaled=value*(original?1:levelFactor[opt.sensitivity]);
    const basic=super.sample(scaled,now);
    this.bridge=false;this.allowInterrupt=false;
    this.sync=null;this.evidence="待測";
    if(!this.inView || now-this.frameAt>480) {
      this.reason="等待主講者";
      return basic;
    }
    // A steady background measured while the lips are still is not speech.
    // Avoid raising the threshold for an isolated click or carrying the
    // estimate between visitors. Keep enough headroom for a soft onset.
    if (this.usable && now-this.shortMotion>280) {
      if(this.staticSince===-Infinity)this.staticSince=now;
      if(now-this.staticSince>=240){
        this.background=.85*this.background+.15*Math.min(.05,scaled);
      }
    } else {this.staticSince=-Infinity;this.background*=.985;}
    const threshold=opt.suppress && !original?Math.max(.006,Math.min(.032,1.35*this.background)):.006;
    const loud=scaled>=threshold;
    if(loud)this.lastAudible=now;
    this.energy.push({t:now,level:loud?scaled:0});
    this.energy=this.energy.filter(e=>now-e.t<980).slice(-42);
    const recent=this.motion.filter(m=>now-m.t<680 && m.amount>=.009);
    // Allow for frame acquisition time and audio latency. Compare independent
    // time stamps in both directions, penalising sustained unrelated noise.
    const sound=this.energy.filter(e=>now-e.t<680&&e.level>=.006);
    const overlap=recent.filter(m=>sound.some(a=>Math.abs(a.t-m.t)<=145));
    const covered=sound.filter(a=>recent.some(m=>Math.abs(m.t-a.t)<=145));
    if(this.usable && this.motion.length>0 && (sound.length||recent.length)) {
      this.sync=recent.length&&sound.length?
        Math.round(100*overlap.length/recent.length*covered.length/sound.length):0;
    }
    const competing=opt.suppress&&this.multiple&&now-this.competingAt<300;
    const matched=overlap.some(m=>now-m.t<=245);
    const repeated=overlap.filter(m=>now-m.t<=400&&m.amount>=.016).length>=2;
    if(this.usable){
      this.evidence=competing?"多人重疊":matched&&repeated&&(this.sync??0)>=50?"高":matched?"中":"低";
    }
    if(basic==="held"){this.reason="按住說話";return basic;}
    if(original){this.reason="原版智慧收音";return basic;}
    if(!this.usable){
      // Only finish a previously admitted syllable while the same face
      // remains tracked. Never begin a turn, or authorize an interruption.
      this.bridge=basic==="unavailable"&&!this.multiple&&now-this.lastGood<=220&&
        now-this.lastPass<=200&&loud;
      this.reason=this.bridge?"短暫遮擋，銜接中":"嘴部暫不可見";
      return this.bridge?"passing":basic==="passing"?"unavailable":basic;
    }
    if(competing && !(this.pairedTurn && matched && repeated && now-this.latestMove<180)){
      this.lastPass=-Infinity;
      this.reason="旁人嘴型活動";
      return "ambiguous";
    }
    if(this.pairedTurn && competing && matched && repeated)this.evidence="高";
    const candidate=basic==="passing" && (loud || now-this.lastPass<135);
    const gentle=!this.multiple&&now-this.latestMove<200&&matched&&
      (overlap.length>=2||recent.some(m=>now-m.t<180&&m.amount>.026))&&
      loud&&now-this.frameAt<=260&&basic==="ready";
    const blocked=opt.suppress && !matched && now-this.lastPass>=155;
    const pass=(candidate||gentle)&&!blocked && now-this.latestMove<345;
    this.allowInterrupt=pass&&matched&&repeated&&this.usable;
    if(pass&&loud)this.lastPass=now;
    this.reason=pass?"嘴型與聲音吻合":!loud&&scaled>=.006?"環境底噪":loud?"有聲音，等待嘴型":now-this.latestMove<180?"有嘴型，等待聲音":"等待說話";
    return pass?"passing":basic==="passing"?"ready":basic;
  }
  override voiceNow(now:number){
    if(this.tuning.mode==="original")return super.voiceNow(now);
    return !this.bridge&&this.inView&&this.usable&&this.lastAudible===now;
  }
  override canInterrupt(now:number){
    return super.canInterrupt(now)&&(this.tuning.mode==="original"||this.allowInterrupt);
  }
}

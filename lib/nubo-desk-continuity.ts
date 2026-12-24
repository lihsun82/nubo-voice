// Local, short-lived continuity cues only. Do not store waveforms or identify people.
// This is NOT source separation. No authority to start a turn or interrupt playback.
type Box={cx:number;cy:number;width:number};
export function periodic(w:Float32Array,rate:number) {
  // Decimate to ~10 kHz, then look for the first strong autocorrelation peak.
  if(!Number.isFinite(rate)||rate<8000||rate>96000||w.length<1024)return 0;
  const step=Math.max(1,Math.round(rate/10000)),n=Math.floor(w.length/step);
  const hi=Math.min(Math.floor(n*.45),Math.floor(rate/step/78));
  const lo=Math.ceil(rate/step/390);
  let peak=0,lag=0,mean=0;
  for(let i=0;i<n;i++)mean+=w[i*step]/n;
  let rising=false,prior=1;
  for(let k=lo-1;k<=hi;k++){
    let dot=0,total=0;
    for(let i=k;i<n;i++){
      const a=w[i*step]-mean,b=w[(i-k)*step]-mean;
      dot+=2*a*b;total+=a*a+b*b;
    }
    const score=dot/(total+1e-10);
    if(rising&&score<prior&&prior>.60&&prior>peak+.10){peak=prior;lag=k-1;}
    rising=score>prior;prior=score;
  }
  return lag ? rate/(step*lag) : 0;
}
export class DeskContinuity {
  private lastEye=-Infinity;
  private lastMatch=-Infinity;
  private lastVoiced=-Infinity;
  private pitch=0;
  private volume=0;
  private count=0;
  private noise=.003;
  private anchor?:Box;
  private blockedUntil=-Infinity;
  extra=false;
  private readonly noisy:boolean;
  constructor(noisy:boolean){this.noisy=noisy;}
  private clear(){
    this.lastMatch=this.lastVoiced=-Infinity;
    this.count=this.pitch=this.volume=0;this.extra=false;
  }
  reset(){this.clear();this.anchor=undefined;this.lastEye=-Infinity;this.noise=.003;}
  frame(face:Box|null,eyes:boolean,n:number,t:number){
    if(n!==1||!face||!eyes||!Number.isFinite(t)||t<=this.lastEye){
      this.reset();if(n>1)this.blockedUntil=t+700;return;
    }
    const p=this.anchor;
    if(t-this.lastEye>240||!p||Math.hypot(p.cx-face.cx,p.cy-face.cy)>.075||
      Math.abs(face.width/p.width-1)>.22)this.clear();
    this.anchor={cx:face.cx,cy:face.cy,width:face.width};this.lastEye=t;
  }
  sample(w:Float32Array,rate:number,rms:number,t:number,strong:boolean,eligible:boolean){
    this.extra=false;
    if(!Number.isFinite(rms)||rms<0||rms>.26||!Number.isFinite(t)||t<this.blockedUntil||
      t<this.lastEye||t-this.lastEye>210||!eligible){this.clear();return false;}
    if(!strong&&t-this.lastMatch>850)this.noise=.96*this.noise+.04*Math.min(.06,rms);
    const limit=this.noisy?420:720;
    if(t-this.lastVoiced>85||t-this.lastMatch>limit)this.clear();
    if(!strong&&this.count<3)return false;
    if(rms<Math.max(this.noisy ? .016:.009,this.noise*(this.noisy?4:3)))return false;
    const hz=periodic(w,rate);
    if(!hz)return false;
    if(this.pitch&&(Math.abs(hz/this.pitch-1)>(this.noisy ? .14:.22)||rms>this.volume*2.1||rms<this.volume*.27)){
      this.clear();if(!strong)return false;
    }
    if(strong){
      this.pitch=this.pitch ? .75*this.pitch+.25*hz:hz;
      this.volume=this.volume ? .75*this.volume+.25*rms:rms;
      this.lastMatch=t;this.count++;
    }
    this.lastVoiced=t;
    this.extra=!strong&&this.count>=3;
    return this.extra;
  }
}
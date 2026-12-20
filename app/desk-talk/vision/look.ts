// Display-only visitor gaze. Never use this to admit audio, start or stop a call.
export type Point=[number,number];
export type EyeSignal={x:number;y:number;centres:[Point,Point]};
type Anchor={cx:number;cy:number;width:number};
type Direction="正前方"|"偏左"|"偏右"|"偏上"|"偏下";
export type Reading={
  label:string;seconds:number;calibrated:boolean;busy:boolean;
  vector:Point|null;ready:boolean;
  // Live display data during a turn. The direction and its dwell time
  // remain unconfirmed until the existing stability window has elapsed.
  transition?:{vector:Point;from:Direction};
};
export function quiet(label:string):Reading {
  return {label,seconds:0,calibrated:false,busy:false,vector:null,ready:false};
}
function usable(e?:EyeSignal):e is EyeSignal {
  return !!e && Number.isFinite(e.x) && Number.isFinite(e.y) && Math.abs(e.x)<.5 && Math.abs(e.y)<.5 &&
    Array.isArray(e.centres) && e.centres.length===2 &&
    e.centres.every(p=>Array.isArray(p)&&p.length===2&&p.every(k=>Number.isFinite(k)&&k>0&&k<1));
}
const median=(v:number[])=>v.sort((a,b)=>a-b)[v.length>>1];
function direction([x,y]:Point, prior?:Direction):Direction {
  const radius=Math.hypot(x,y);
  // Hysteresis avoids flipping labels around the edge of the neutral region.
  const threshold=prior==="正前方" ? 1.11 : prior ? .88 : 1;
  if (radius<threshold)return "正前方";
  return Math.abs(x)>=Math.abs(y)?(x<0?"偏左":"偏右"):(y<0?"偏上":"偏下");
}

export class LookTracker {
  enabled=true;
  private anchor?:Anchor;
  private last=-Infinity;
  private start?:number;
  private retryUntil=-Infinity;
  private samples:Point[]=[];
  private baseline?:Point;
  private smooth?:Point;
  private candidate?:Direction;
  private since=0;
  private stable?:Direction;

  private release(){
    this.smooth=undefined;this.stable=this.candidate=undefined;this.since=0;
  }
  reset(){
    this.release();this.samples=[];this.start=undefined;this.baseline=undefined;
    this.last=-Infinity;this.anchor=undefined;this.retryUntil=-Infinity;
  }
  calibrate(now:number){
    if(!this.enabled || now-this.last>=450)return;
    this.release();this.samples=[];this.start=now;this.retryUntil=-Infinity;
  }
  observe(now:number,count:number,f:Anchor|null,e?:EyeSignal):Reading {
    if(!this.enabled){this.reset();return quiet("已關閉")}
    if(!Number.isFinite(now) || now<=this.last || !f || count!==1) {
      this.reset();
      return quiet(count>1?"多人入鏡，暫停估計":count?"請正對鏡頭":"等待入鏡");
    }
    const a=this.anchor;
    if(now-this.last>=500 || (a && (Math.hypot(f.cx-a.cx,f.cy-a.cy)>Math.max(.11,a.width*.5)
        || Math.abs(Math.log(f.width/a.width))>.38))) this.reset();
    if(!usable(e)){
      this.release();this.samples=[];
      return {...quiet("雙眼不清楚"),calibrated:!!this.baseline,busy:this.start!==undefined};
    }
    const gap=now-this.last;
    this.last=now;this.anchor={cx:f.cx,cy:f.cy,width:f.width};
    if(now<this.retryUntil)return {...quiet("請重試校正"),ready:true,calibrated:!!this.baseline};
    if(this.start!==undefined){
      // Allow time to look back up after touching the button. Require a
      // consistent view, otherwise keep the previous baseline and allow retry.
      const dt=now-this.start;
      if(dt>3500){
        this.samples=[];this.start=undefined;this.retryUntil=now+1200;
        return {...quiet("請重試校正"),ready:true,calibrated:!!this.baseline};
      }
      if(dt>=500){
        this.samples.push([e.x,e.y]);
        this.samples=this.samples.slice(-10);
      }
      if(dt>=1250 && this.samples.length>=5){
        const x=median(this.samples.map(p=>p[0])),y=median(this.samples.map(p=>p[1]));
        if(Math.abs(x)<.095 && Math.abs(y)<.10 &&
          this.samples.filter(p=>Math.hypot(p[0]-x,p[1]-y)<.035).length>=Math.max(5,this.samples.length*.75)){
          this.baseline=[x,y];this.samples=[];this.start=undefined;
        }
      }
      if(this.start!==undefined)return {...quiet("校正中，請看鏡頭"),busy:true};
    }
    const [bx,by]=this.baseline??[0,0];
    const x=(e.x-bx)/.080,y=(e.y-by)/.063;
    const k=1-Math.exp(-gap/105);
    const prev=this.smooth;
    const v:Point=prev?[prev[0]+k*(x-prev[0]),prev[1]+k*(y-prev[1])]:[x,y];
    this.smooth=v;
    const next=direction(v,this.stable);
    if(next!==this.candidate){this.since=now;this.candidate=next}
    if(now-this.since<145){
      const reading={...quiet("確認方向中"),calibrated:!!this.baseline,ready:true};
      // release() drops the lock on missing eyes, a new visitor or calibration.
      return this.stable?{...reading,transition:{vector:v,from:this.stable}}:reading;
    }
    this.stable=next;
    return {label:next,seconds:Math.floor((now-this.since)/100)/10,vector:v,
      calibrated:!!this.baseline,busy:false,ready:true};
  }
}

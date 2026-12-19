import { deskVisitor } from "./nubo-face-wake-gate.ts";
import type { FacePresence } from "./nubo-face-wake-gate.ts";

export const deskMicModes = ["normal","smart","strict"] as const;
export type DeskMicMode = typeof deskMicModes[number];
export const defaultDeskMic: DeskMicMode = "normal";
export const isDeskMicMode = (v: unknown): v is DeskMicMode =>
  typeof v === "string" && deskMicModes.some(m=>m===v);
export type DeskFace = FacePresence & { gap?: number };
export const preRollMs = 240;
export type GateStatus = "waiting"|"ready"|"passing"|"held"|"ambiguous"|"suspended"|"unavailable";
type GuardMode = Exclude<DeskMicMode,"normal">;

function valid(f:DeskFace) {
  return [f.cx,f.cy,f.width,f.height].every(Number.isFinite) && f.cx>=0 && f.cx<=1 &&
    f.cy>=0 && f.cy<=1 && f.width>=.10 && f.height>=.12;
}
const distance = (a:DeskFace,b:DeskFace) => Math.hypot(a.cx-b.cx,a.cy-b.cy);
const score=(f:DeskFace,target:DeskFace)=>distance(f,target)+.09*Math.abs(Math.log(f.width/target.width));
const usable=(f:DeskFace)=>Number.isFinite(f.gap) && f.gap!>=0 && f.gap!<=1.25;

// A call has one spatial anchor. Only short-lived boxes and aperture values
// are needed. Do not identify visitors or hand a call to the loudest face.
export class DeskSpeech {
  readonly mode:GuardMode;
  private anchor?:DeskFace;
  private target?:DeskFace;
  private lastFrame=-Infinity;
  private seen=-Infinity;
  private previous?:number;
  private lastMove=-Infinity;
  private firstMove=-Infinity;
  private confirmed=-Infinity;
  private lastVoice=-Infinity;
  private voicedFrom=-Infinity;
  private authorized=-Infinity;
  private onset=-Infinity;
  private previousLevel=0;
  private heldUntil=-Infinity;
  private down=false;
  private floor=.002;
  private others:DeskFace[]=[];
  private competing=-Infinity;
  private landmarks=false;
  private canHold=false;
  private cutoff=-Infinity;

  constructor(mode: GuardMode, initial:DeskFace[] = []) {
    this.mode=mode;
    this.pick(initial);
  }
  private pick(faces:DeskFace[]) {
    const chosen=deskVisitor(faces);
    if(!chosen)return;
    this.anchor=this.target={...chosen,gap:undefined};
    this.others=faces.filter(f=>f!==chosen && valid(f));
  }
  private clearMotion() {
    this.previous=undefined;
    this.firstMove=this.lastMove=this.confirmed=this.authorized=-Infinity;
    this.cutoff=-Infinity;
  }
  private lost() {
    this.clearMotion();
    this.seen=this.heldUntil=-Infinity;
    this.canHold=false;
    return null;
  }
  observe(faces:DeskFace[], captured:number, now:number):DeskFace|null {
    if (!Number.isFinite(captured)||!Number.isFinite(now)||captured>now+10||
        captured<=this.lastFrame||now-captured>300) return this.lost();
    const dt=captured-this.lastFrame;
    this.lastFrame=captured;
    if(!this.target)this.pick(faces);
    const target=this.target,anchor=this.anchor;
    if(!target||!anchor)return this.lost();
    const list=faces.filter(valid);
    const nearby=list.filter(f=>distance(f,anchor)<Math.min(.30,.13+anchor.width*.5) &&
        f.width/anchor.width>.56 && f.width/anchor.width<1.8 &&
        score(f,target)<=Math.max(.067,Math.min(.115,target.width*.31)))
      .sort((a,b)=>score(a,target)-score(b,target));
    const face=nearby[0];
    // Never promote the companion after a crossing, detector reordering or
    // brief occlusion. Reacquire only next to the last reliable position.
    if(!face || (nearby[1]&&score(nearby[1],target)-score(face,target)<.055) ||
       (this.seen===-Infinity && score(face,target)>.075) ||
       this.others.some(o=>score(face,o)<score(face,target)+.02))return this.lost();

    const strict=this.mode==="strict";
    const other=list.filter(f=>f!==face);
    const conflict=other.length>1 || other.some(f=>{
      if(distance(face,f)<Math.max(.10,(face.width+f.width)*.29))return true;
      if(!usable(f))return strict;
      const prior=this.others.find(o=>distance(o,f)<.12);
      if(!prior||!usable(prior))return f.gap!>.062;
      return Math.abs(f.gap!-prior.gap!)>=(strict ? .025:.032) && Math.max(f.gap!,prior.gap!)>.043;
    });
    this.others=other;
    this.target=face;
    this.seen=captured;
    this.canHold=true;
    this.landmarks=usable(face);
    if(conflict)this.competing=now;
    if(!this.landmarks || conflict || now-this.competing<(strict?300:190)) {
      this.clearMotion();
      if(this.landmarks && !conflict)this.previous=face.gap;
      return face;
    }
    if(dt>260 || dt<22)this.clearMotion();
    const gap=face.gap!;
    const prev=this.previous;
    this.previous=gap;
    if(prev===undefined)return face;
    const delta=Math.abs(gap-prev);
    // Reject landmark jitter, including low-amplitude alternation on a
    // stationary mouth. Multiple visitors always require repeat evidence.
    const motion=delta>=(strict ? .038:.026) && Math.max(prev,gap)>=(strict ? .075:.055);
    if(motion){
      const repeat=captured-this.lastMove<=260;
      if(!repeat)this.firstMove=captured;
      this.lastMove=captured;
      if(repeat || (!strict&&!other.length&&delta>=.065))this.confirmed=captured;
    }
    return face;
  }

  // Earliest capture time that may leave the delayed microphone path.
  admittedFrom() { return this.cutoff; }
  voiceNow(now:number) { return this.canHold && this.lastVoice===now && this.authorized===now; }

  press(down:boolean,now:number) {
    if(down && !this.down && this.mode==="smart" && this.target && now-this.seen<400) {
      this.heldUntil=now+12000;
      this.clearMotion();
    }
    if(!down)this.heldUntil=-Infinity;
    this.down=down;
  }

  sample(rms:number,now:number):GateStatus {
    const strict=this.mode==="strict";
    if(!Number.isFinite(now)||!this.canHold||now-this.seen>260)return "waiting";
    if(!strict && this.down && now<this.heldUntil)return "held";
    if(!this.landmarks)return "unavailable";
    const blocked=now-this.competing<(strict?300:190);
    if(!Number.isFinite(rms)||rms<0)return blocked?"ambiguous":"ready";
    const threshold=Math.max(strict ? .009:.006,Math.min(.032,this.floor*(strict?3.4:2.4)));
    const voice=rms>=threshold;
    if(voice) {
      if(now-this.lastVoice>75) this.voicedFrom=this.onset=now;
      else if(rms>this.previousLevel*1.65 && rms>threshold*1.35)this.onset=now;
      this.lastVoice=now;
    } else {
      this.floor=.97*this.floor+.03*rms;
    }
    this.previousLevel=rms;
    if(blocked)return "ambiguous";
    if(!voice || now-this.confirmed>(strict?135:170))return "ready";

    // A conversation already audible during silence is not a fresh onset.
    // Only a new onset or level rise close to lip motion may start a turn.
    const continuing=now-this.authorized<=245 && this.authorized>=this.firstMove-175 &&
      this.voicedFrom<=this.authorized;
    const synchronized=this.onset>=Math.max(this.firstMove-160,this.confirmed-370) && this.onset<=this.confirmed+105;
    if(!continuing && !synchronized)return "ready";
    if(!continuing)this.cutoff=Math.max(this.firstMove,this.onset,this.voicedFrom);
    this.authorized=now;
    return "passing";
  }
}

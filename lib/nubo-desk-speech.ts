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
const rank = (f:DeskFace) => Math.abs(f.cx-.5)+.35*Math.abs(f.cy-.46)-.25*Math.min(.48,f.width);

// Track only the position that greeted the guest. Never select by loudness or
// hand a call to another visible face when the original speaker disappears.
export class DeskSpeech {
  readonly vision:boolean = false;
  readonly mode: GuardMode;
  private anchor: DeskFace | undefined;
  private target: DeskFace | undefined;
  private lastFrame = -Infinity;
  private seen = -Infinity;
  private previous: number | undefined;
  private lastMove = -Infinity;
  private repeatedMove = -Infinity;
  private smallMove = -Infinity;
  private smallConfirmed = -Infinity;
  private lastVoice = -Infinity;
  private confirmed = -Infinity;
  private heldUntil = -Infinity;
  private down = false;
  private floor = .002;
  private other: DeskFace | undefined;
  private competing = -Infinity;
  private landmarks = false;
  private canHold = false;

  constructor(mode: GuardMode, initial:DeskFace[] = []) {
    this.mode=mode;
    this.pick(initial);
  }

  private pick(faces:DeskFace[]) {
    const list=faces.filter(f=>valid(f)&&f.width>=.16&&f.height>=.18&&
      Math.abs(f.cx-.5)<=.32&&f.cy>=.12&&f.cy<=.9).sort((a,b)=>rank(a)-rank(b));
    if (!list.length || (list.length>1 && rank(list[1])-rank(list[0])<.035)) return;
    this.anchor=this.target={...list[0],gap:undefined};
  }

  protected seedTracked(face:DeskFace){
    if(valid(face))this.target=this.anchor={...face,gap:undefined};
  }
  private clearMotion() {
    this.previous=undefined;
    this.smallMove=this.smallConfirmed=-Infinity;
    this.lastMove=this.repeatedMove=this.confirmed=this.lastVoice=-Infinity;
  }

  private lost() {
    this.clearMotion();
    this.seen=this.heldUntil=-Infinity;
    this.canHold=false;
    this.other=undefined;
    return null;
  }

  // Returns just the matching guest for the configured absence timer.
  observe(faces:DeskFace[], captured:number, now:number):DeskFace|null {
    if (!Number.isFinite(captured)||captured>now+10||captured<=this.lastFrame) return this.lost();
    if (now-captured>500) {
      // A delayed frame may not authorize audio. A held button can resume
      // only on a fresh match; an actual missing face cancels the press.
      this.clearMotion();
      this.canHold=false;
      return null;
    }
    const dt=captured-this.lastFrame;
    this.lastFrame=captured;
    if (!this.target) this.pick(faces);
    const target=this.target,anchor=this.anchor;
    if (!target || !anchor) return this.lost();
    const match = (f:DeskFace)=>distance(f,target)+.09*Math.abs(Math.log(f.width/target.width));
    const possible=faces.filter(f=>valid(f)&&distance(f,anchor)<Math.min(.32,.15+anchor.width*.55)&&
      f.width/anchor.width>.50 && f.width/anchor.width<1.95 &&
      match(f)<=Math.max(.09,Math.min(.21,target.width*.56))).sort((a,b)=>match(a)-match(b));
    if (!possible.length || (possible[1]&&match(possible[1])-match(possible[0])<.055)) return this.lost();
    const face=possible[0];
    this.target=face;
    this.seen=captured;
    if (dt>520) this.clearMotion();
    const other=faces.find(f=>f!==face&&valid(f));
    if (other && this.other && distance(other,this.other)<.13 &&
        Math.abs((other.gap??NaN)-(this.other.gap??NaN))>.04) this.competing=now;
    this.other=other;
    this.canHold=true;
    this.landmarks = Number.isFinite(face.gap) && face.gap!>=0 && face.gap!<=1.25;
    if (!this.landmarks) { this.clearMotion(); return face; }
    const gap=face.gap!;
    const strict=this.mode==="strict";
    const motion=this.previous!==undefined && Math.abs(gap-this.previous)>=(strict ? .042:.029)
      && Math.max(this.previous,gap)>=(strict ? .07:.05);
    // Short greetings can have several small movements rather than one large
    // one. Require a single tracked face, two fresh movements and clear audio.
    // Do not relax strict mode, competing faces, static frames or lost tracking.
    if (strict || other || now-this.competing<400 || dt>240) {
      this.smallMove=this.smallConfirmed=-Infinity;
    } else if (this.previous!==undefined && Math.abs(gap-this.previous)>=.0075 &&
               Math.max(gap,this.previous)>=.038) {
      if (captured-this.smallMove<=210) this.smallConfirmed=captured;
      this.smallMove=captured;
    }
    this.previous=gap;
    if (motion) {
      const repeat=captured-this.lastMove<=395;
      if (repeat) this.repeatedMove=captured;
      this.lastMove=captured;
      // Strict mode needs two recent movements and a quiet secondary face.
      if (!strict || (repeat && now-this.competing>360)) this.confirmed=captured;
    }
    return face;
  }

  // An open gate can include a short tail. Only a fresh voice sample
  // should extend the interrupt clock.
  voiceNow(now:number) { return this.canHold && now===this.lastVoice; }

  // Only used while the assistant is speaking. A lone mouth opening or a
  // stale match cannot turn loudspeaker leakage into a request to interrupt.
  canInterrupt(now:number) {
    return this.canHold && this.landmarks && now-this.seen<=240 &&
      now-this.repeatedMove<=240;
  }

  press(down:boolean,now:number) {
    if (down && !this.down && this.mode==="smart" && this.target && now-this.seen<850) {
      this.heldUntil=now+12000;
    }
    if (!down) this.heldUntil=-Infinity;
    this.down=down;
  }

  sample(rms:number,now:number):GateStatus {
    const strict=this.mode==="strict";
    if (!this.canHold) return "waiting";
    if (!strict && this.down && now<this.heldUntil && now-this.seen<680) return "held";
    if (now-this.seen>(strict?360:480)) return "waiting";
    if (!this.landmarks) return "unavailable";
    if (!Number.isFinite(rms)||rms<0) return "ready";
    const threshold=Math.max(strict ? .009:.006,Math.min(.032,this.floor*(strict?3.4:2.4)));
    if (rms<threshold) this.floor=.97*this.floor+.03*rms;
    else this.lastVoice=now;
    if (strict && now-this.competing<360) return "ambiguous";
    if (!strict && !this.other && now-this.smallConfirmed<210 &&
        rms>=Math.max(.012,threshold*1.35)) return "passing";
    if (now-this.confirmed < (strict?225:345) && now-this.lastVoice<135) return "passing";
    return "ready";
  }
}

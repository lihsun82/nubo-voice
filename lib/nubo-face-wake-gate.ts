export type FacePresence = {
  cx: number;
  cy: number;
  width: number;
  height: number;
  // Only present when the local landmark model also confirmed this region.
  gap?: number;
};

export type FaceWakeStatus =
  | "waiting"
  | "approaching"
  | "busy"
  | "locked"
  | "suppressed"
  | "clearing";

export type FaceWakeUpdate = {
  wake: boolean;
  status: FaceWakeStatus;
  candidate: FacePresence | null;
  arrivalAt?: number;
};

type Track = { face: FacePresence; t: number };
type Approach = Track & {
  start: number; n: number; checked: number;
  closeSingle: boolean; landmarks: number;
  reference?: Track; confirmed: boolean; moved: boolean;
};
const repeatWindow = 120_000;
function eligible(f: FacePresence) {
  return [f.cx,f.cy,f.width,f.height].every(Number.isFinite) &&
    f.width >= .16 && f.height >= .18 && f.cx >= .18 && f.cx <= .82 && f.cy >= .12 && f.cy <= .9;
}
function distance(a: FacePresence,b: FacePresence) {
  return Math.hypot(a.cx-b.cx,a.cy-b.cy);
}
// No identity or persistent face profile. A fresh sequence of empty frames
// separates visits even when two guests stand in exactly the same spot.
const emptyMs = 420;
const maxFrameGap = 350;
const handoffMs = 420;
export class FaceWakeGate {
  private readonly quickArrival:boolean;
  constructor(quickArrival = false) {this.quickArrival=quickArrival;}
  private phase: "first" | "occupied" | "next" = "first";
  private lastWake = -Infinity;
  private resumeAt = -Infinity;
  private lastFrame = -Infinity;
  private emptySince = Infinity;
  private emptyFrames = 0;
  private pending: Approach | null = null;
  private greeted = false;
  private quietEnds: number[] = [];
  private lastNotice = -Infinity;

  // A stopped camera, missing frames or a suspended tab are not an exit.
  interrupted() {
    this.pending = null;
    this.emptyFrames = 0;
    this.emptySince = Infinity;
  }
  private clearView(now: number) {
    return this.emptyFrames>=4 && this.lastFrame-this.emptySince>=emptyMs &&
      now-this.lastFrame<=maxFrameGap;
  }
  get waitingForExit() { return this.phase==="occupied"; }
  limited(now: number) { return this.quietEnds.length>=2 && now-this.quietEnds[0]<repeatWindow; }

  finishGreeting(now: number, heard: boolean) {
    if (heard) this.quietEnds = [];
    else if (this.greeted) this.quietEnds = [...this.quietEnds.slice(-1), now];
    this.greeted = false;
    this.pending = null;
    // Preserve an exit already confirmed at the configured hang-up deadline.
    if (this.clearView(now)) this.phase = "next";
    else if (this.phase!=="next") this.phase = "occupied";
    this.resumeAt = Math.max(this.resumeAt, now);
  }

  afterAbsence(now:number) {
    // Missing the tracked speaker does not mean a bystander left the frame.
    this.phase = this.clearView(now) ? "next" : "occupied";
    this.resumeAt = Math.max(this.resumeAt, now);
    this.pending = null;
  }

  afterManualHangup(now: number) {
    this.finishGreeting(now, true);
  }

  update(faces: FacePresence[], now: number, busy = false, notBefore = -Infinity): FaceWakeUpdate {
    const valid = faces.filter(eligible);
    const candidate = [...valid].sort((a,b) => b.width*b.height-a.width*a.height)[0] ?? null;
    const result = (status: FaceWakeStatus, wake=false) => ({status,wake,candidate});
    if (!Number.isFinite(now) || now<=this.lastFrame || now<this.resumeAt) return result("clearing");
    if (now-this.lastFrame>maxFrameGap) this.interrupted();
    this.lastFrame=now;
    if (faces.length===0) {
      if (this.emptyFrames===0) this.emptySince=now;
      this.emptyFrames++;
    } else {
      this.emptyFrames=0;
      this.emptySince=Infinity;
    }
    if (busy) {
      this.phase="occupied";
      this.pending=null;
      return result("busy");
    }
    if (this.phase==="occupied") {
      if (!this.clearView(now)) return result(candidate ? "locked" : "clearing");
      this.phase="next";
    }
    const handoff=this.phase==="next";
    // Do not pool evidence across a miss or a group. Never open audio based
    // on one landmark, static imagery or a single pass through the frame.
    if (!candidate || (handoff && faces.length!==1)) {
      this.pending=null;
      return result("waiting");
    }
    const closeSingle=this.quickArrival && !handoff && faces.length===1 &&
      candidate.width>=.23 && candidate.height>=.25 && Math.abs(candidate.cx-.5)<=.2 &&
      Math.abs(candidate.cy-.5)<=.28;
    const p=this.pending;
    const next=p && valid.find(f=>distance(f,p.face)<=.19 && Math.abs(f.width/p.face.width-1)<.5);
    const c:Approach=this.pending=p && next
      ? {...p,face:next,t:now,n:p.n+1,closeSingle:p.closeSingle && closeSingle}
      : {face:candidate,t:now,start:now,n:1,closeSingle,landmarks:0,confirmed:false,moved:false,checked:-Infinity};
    // Compare verified frames only. A still image can pass both models.
    // Small shifts in pose or scale count too; no speech or gesture required.
    const gap=c.face.gap;
    if (gap!==undefined && Number.isFinite(gap) && gap>=0 && gap<=1.25 && now-c.checked>=160) {
      if (!c.reference || now-c.checked>850 || now-c.reference.t>2200) {
        c.reference = {face:c.face,t:now};
        c.landmarks=0;
        c.moved = c.confirmed = false;
      } else {
        const first=c.reference.face;
        c.confirmed=true;
        c.moved ||= distance(first,c.face)>=.009 ||
          Math.abs(c.face.width/first.width-1)>=.04 || Math.abs(gap-first.gap!)>=.035;
      }
      c.landmarks++;
      c.checked = now;
    }
    // Stronger evidence for a shorter first dwell: one close centered guest
    // throughout, three spaced landmark confirmations and a fresh final check.
    // The original motion, frame count, cooldown and quiet-call locks still apply.
    const early=c.closeSingle && c.landmarks>=3 && now-c.checked<=180;
    if (now-c.start<(handoff ? handoffMs : early ? 480 : 1000) || c.n<(handoff ? 4 : 5) ||
        now-this.lastWake<4000 || now<notBefore || !c.confirmed || !c.moved ||
        now-c.checked>(handoff ? 260 : 500)) return result("approaching");
    // One silent guest must not block the next person. Two unanswered
    // automatic calls still require a button press or expiry of the window.
    if (this.limited(now)) {
      this.pending=null;
      if (now-this.lastNotice<15_000) return result("locked");
      this.lastNotice=now;
      return result("suppressed");
    }
    this.phase="occupied";
    this.greeted=true;
    this.lastWake=now;
    this.pending=null;
    return {...result("locked",true),arrivalAt:c.start};
  }
}

// In-call presence tolerates a guest leaning away from the central wake zone.
// Only local detector results count. Audio activity cannot extend this timer.
export class DeskCallPresence {
  private lastFrame = 0;
  private missingSince: number | null = null;
  private returnedAt = -Infinity;
  private ended = false;
  start(now: number) {
    this.lastFrame = now;
    this.missingSince = null;
    this.returnedAt = -Infinity;
    this.ended = false;
  }
  observe(faces: FacePresence[], now: number) {
    this.lastFrame = now;
    const present = faces.some(f => [f.cx,f.cy,f.width,f.height].every(Number.isFinite) &&
      f.cx >= 0 && f.cx <= 1 && f.cy >= 0 && f.cy <= 1 && f.width >= .10 && f.height >= .12);
    if (present) {
      // A real return gets a fresh silence interval. Ignore isolated detector
      // misses so a flickering face cannot keep an unattended call alive.
      if (this.missingSince !== null && now - this.missingSince >= 500) this.returnedAt = now;
      this.missingSince = null;
    } else this.missingSince ??= now;
  }
  // A foreground desk has two independent clocks. While the guest is gone
  // only check() may expire the conversation; the camera watchdog stays on.
  defersIdle(now: number, idleMs: number) {
    return this.ended || this.missingSince !== null || now - this.returnedAt < idleMs;
  }
  remaining(now: number, seconds: number) {
    if (this.missingSince === null) return null;
    return Math.max(0, Math.ceil((this.missingSince + seconds * 1000 - now) / 1000));
  }
  check(now: number, seconds: number) {
    if (this.ended) return null;
    const reason = now - this.lastFrame >= 2500 ? "stalled"
      : this.remaining(now, seconds) === 0 ? "absent" : null;
    if (reason) this.ended = true;
    return reason;
  }
}

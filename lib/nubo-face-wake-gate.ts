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
const handoffMs = 320;
export class FaceWakeGate {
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
  // After the previous call has been disposed, recheck the incoming
  // visitor on a fresh frame. Never transfer speech, audio or a session.
  acceptArrival(probe:FaceWakeGate,now:number) {
    this.phase="next";
    this.resumeAt=now;
    this.pending=probe.verified;
    this.lastFrame=probe.lastFrame;
  }
  private verified:Approach|null=null;
  interrupted() {
    this.verified=null;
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

  update(faces: FacePresence[], now: number, busy = false, notBefore = -Infinity, eyes?:ReadonlySet<FacePresence>): FaceWakeUpdate {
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
    const p=this.pending;
    const near = p && eyes ? valid.map(f=>({f,cost:distance(f,p.face)+.1*Math.abs(Math.log(f.width/p.face.width))}))
      .sort((a,b)=>a.cost-b.cost) : [];
    if (p && eyes && (!near.length || near[0].cost>.14 || (near[1] && near[1].cost-near[0].cost<.05))) {
      this.pending=null;
      return {...result("waiting"),candidate:null};
    }
    const next=eyes ? near[0]?.f : p && valid.find(f=>distance(f,p.face)<=.19 && Math.abs(f.width/p.face.width-1)<.5);
    const c:Approach=this.pending=p && next
      ? {...p,face:next,t:now,n:p.n+1}
      : {face:candidate,t:now,start:now,n:1,confirmed:false,moved:false,checked:-Infinity};
    // Compare verified frames only. A still image can pass both models.
    // Small shifts in pose or scale count too; no speech or gesture required.
    const gap=c.face.gap;
    const mouthOk=gap!==undefined && Number.isFinite(gap) && gap>=0 && gap<=1.25;
    if ((mouthOk || eyes?.has(c.face)) && now-c.checked>=160) {
      if (!c.reference || now-c.checked>850 || now-c.reference.t>2200) {
        c.reference = {face:c.face,t:now};
        c.moved = c.confirmed = false;
      } else {
        const first=c.reference.face;
        c.confirmed=true;
        c.moved ||= distance(first,c.face)>=.009 ||
          Math.abs(c.face.width/first.width-1)>=.04 || (mouthOk && first.gap!==undefined && Math.abs(gap!-first.gap)>=.035);
      }
      c.checked = now;
    }
    if (now-c.start<(handoff ? handoffMs : 400) || c.n<(handoff ? 4 : 5) ||
        (!handoff && now-this.lastWake<4000) || now<notBefore || !c.confirmed || !c.moved ||
        now-c.checked>(handoff ? 260 : 500)) return eyes ? {...result("approaching"),candidate:c.face} : result("approaching");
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
    this.verified=c;
    this.lastWake=now;
    this.pending=null;
    return {...result("locked",true),candidate:eyes?c.face:candidate,arrivalAt:c.start};
  }
}

// A fresh, uninterrupted empty interval followed by one moving visitor.
// A short same-position return remains the original call. No identity data.
export class DeskChange {
  private last=-Infinity;
  private since=Infinity;
  private count=0;
  private previous?:FacePresence;
  private probe?:FaceWakeGate;
  reset() {
    this.since=Infinity; this.count=0; this.previous=undefined;
    this.last=-Infinity; this.probe=undefined;
  }
  observe(faces:FacePresence[],now:number,eyes?:ReadonlySet<FacePresence>) {
    if(now<=this.last||now-this.last>maxFrameGap)this.reset();
    this.last=now;
    if(!faces.length) {
      this.probe=undefined;
      if(this.count===0)this.since=now; this.count++;
      return null;
    }
    const f=faces.length===1&&eligible(faces[0])?faces[0]:undefined;
    if(!f){this.reset();return null;}
    const gap=now-this.since, prev=this.previous;
    if(!this.probe&&prev&&this.count>=4&&gap>=520&&
      (gap>=1600||distance(prev,f)>.13||Math.abs(f.width/prev.width-1)>.24)) {
      // A probe has no prior greeting. Start with fresh evidence.
      this.probe=new FaceWakeGate();
    }
    this.count=0;this.since=Infinity;
    if(!this.probe){this.previous=f;return null;}
    const result=this.probe.update(faces,now,false,-Infinity,eyes);
    return {ready:result.wake?this.probe:null};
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
  transferred(now:number){this.returnedAt=now;this.missingSince=null;}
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

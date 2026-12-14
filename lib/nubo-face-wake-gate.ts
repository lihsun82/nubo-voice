export type FacePresence = {
  cx: number;
  cy: number;
  width: number;
  height: number;
};

export type FaceWakeStatus =
  | "waiting"
  | "approaching"
  | "busy"
  | "locked"
  | "clearing";

export type FaceWakeUpdate = {
  wake: boolean;
  status: FaceWakeStatus;
  candidate: FacePresence | null;
};

type Track = { face: FacePresence; t: number };
function eligible(f: FacePresence) {
  return [f.cx,f.cy,f.width,f.height].every(Number.isFinite) &&
    f.width >= .16 && f.height >= .18 && f.cx >= .18 && f.cx <= .82 && f.cy >= .12 && f.cy <= .9;
}
function distance(a: FacePresence,b: FacePresence) {
  return Math.hypot(a.cx-b.cx,a.cy-b.cy);
}
// Ephemeral geometry only. A call freezes the previous position until idle.
export class FaceWakeGate {
  private lastWake = -Infinity;
  private resumeAt = -Infinity;

  // Only a deliberate press on the desk hang-up button permits the same
  // position to trigger again. Automatic hang-ups keep the departure lock.
  afterManualHangup(now: number) {
    this.previous = null;
    this.pending = null;
    this.manualBusyAt = null;
    this.resumeAt = now + 5000;
  }
  private previous: Track | null = null;
  private pending: (Track & { start: number; n: number }) | null = null;
  private manualBusyAt: number | null = null;

  update(faces: FacePresence[], now: number, busy = false): FaceWakeUpdate {
    const valid = faces.filter(eligible);
    const candidate = [...valid].sort((a,b) => b.width*b.height-a.width*a.height)[0] ?? null;
    const result = (status: FaceWakeStatus,wake=false) => ({status,wake,candidate});
    if (busy) {
      this.pending=null;
      if (this.previous) this.previous.t=now;
      else this.manualBusyAt=now;
      return result("busy");
    }
    if (now < this.resumeAt) return result("clearing");
    if (this.manualBusyAt !== null) {
      if (now-this.manualBusyAt < 3000) {
        if (candidate) {
          this.previous={face:candidate,t:now};
          this.manualBusyAt=null;
        }
        return result(candidate ? "locked" : "clearing");
      }
      this.manualBusyAt=null;
    }
    if (this.previous && now-this.previous.t>=3000) this.previous=null;
    if (this.pending && now-this.pending.t>550) this.pending=null;
    if (!candidate) return result(this.previous ? "clearing" : "waiting");
    const p=this.pending;
    const next=p && valid.find(f=>distance(f,p.face)<=.19 && Math.abs(f.width/p.face.width-1)<.5);
    const old=this.previous;
    const close=old && valid.find(f=>distance(f,old.face)<.24);
    if (close && (!next || valid.length>1)) {
      this.previous={face:close,t:now};
      this.pending=null;
      return result("locked");
    }
    const c=this.pending=p && next
      ? {face:next,t:now,start:p.start,n:p.n+1}
      : {face:candidate,t:now,start:now,n:1};
    if (now-c.start<1000 || c.n<5 || now-this.lastWake<4000) return result("approaching");
    this.previous={face:c.face,t:now};
    this.lastWake=now;
    this.pending=null;
    return result("locked",true);
  }
}

// In-call presence tolerates a guest leaning away from the central wake zone.
// Only local detector results count. Audio activity cannot extend this timer.
export class DeskCallPresence {
  private lastFrame = 0;
  private missingSince: number | null = null;
  private ended = false;
  start(now: number) {
    this.lastFrame = now;
    this.missingSince = null;
    this.ended = false;
  }
  observe(faces: FacePresence[], now: number) {
    this.lastFrame = now;
    const present = faces.some(f => [f.cx,f.cy,f.width,f.height].every(Number.isFinite) &&
      f.cx >= 0 && f.cx <= 1 && f.cy >= 0 && f.cy <= 1 && f.width >= .10 && f.height >= .12);
    if (present) this.missingSince = null;
    else this.missingSince ??= now;
  }
  check(now: number, seconds: number) {
    if (this.ended) return null;
    const reason = now - this.lastFrame >= 2500 ? "stalled"
      : this.missingSince !== null && now - this.missingSince >= seconds * 1000 ? "absent" : null;
    if (reason) this.ended = true;
    return reason;
  }
}

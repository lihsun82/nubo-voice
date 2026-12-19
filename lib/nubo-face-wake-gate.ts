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
};

type Track = { face: FacePresence; t: number };
type Approach = Track & {
  start: number; n: number; checked: number; initialWidth: number;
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
// Ephemeral geometry only. A call freezes the previous position until idle.
export class FaceWakeGate {
  private lastWake = -Infinity;
  private resumeAt = -Infinity;
  private lastFrame = -Infinity;
  private manualUntil = -Infinity;
  private greeted: FacePresence | null = null;
  // Coarse position, scale and timing only. Never persist or send face data.
  private quiet: Track[] = [];
  private quietEnds: number[] = [];
  private lastNotice = -Infinity;

  finishGreeting(now: number, heard: boolean) {
    const face = this.greeted;
    this.greeted = null;
    if (heard) {
      this.quiet = [];
      this.quietEnds = [];
    } else if (face) {
      this.quiet = [...this.quiet.slice(-3), {face,t:now}];
      this.quietEnds = [...this.quietEnds.slice(-1), now];
    }
    this.resumeAt = Math.max(this.resumeAt, now);
    this.pending = null;
  }

  // A real departure releases the arrival lock, not the quiet-call history.
  afterAbsence(now:number, guarded:boolean) {
    this.previous = this.pending = null;
    this.manualBusyAt = guarded ? now : null;
    this.resumeAt = Math.max(this.resumeAt, now);
  }

  // Only a deliberate press on the desk hang-up button permits the same
  // position to trigger again. Automatic hang-ups keep the departure lock.
  afterManualHangup(now: number) {
    this.finishGreeting(now, true);
    this.previous = null;
    this.pending = null;
    this.manualBusyAt = null;
    this.resumeAt = now + 5000;
    this.manualUntil = this.resumeAt + 10_000;
  }
  private previous: Track | null = null;
  private pending: Approach | null = null;
  private manualBusyAt: number | null = null;

  update(faces: FacePresence[], now: number, busy = false): FaceWakeUpdate {
    const valid = faces.filter(eligible);
    const candidate = [...valid].sort((a,b) => b.width*b.height-a.width*a.height)[0] ?? null;
    const result = (status: FaceWakeStatus,wake=false) => ({status,wake,candidate});
    if (!Number.isFinite(now) || now<=this.lastFrame) return result("clearing");
    this.lastFrame=now;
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
    const c:Approach=this.pending=p && next
      ? {...p,face:next,t:now,n:p.n+1}
      : {face:candidate,t:now,start:now,n:1,confirmed:false,moved:false,checked:-Infinity,initialWidth:candidate.width};
    // Compare verified frames only. A still image can pass both models.
    // Small shifts in pose or scale count too; no speech or gesture required.
    const gap=c.face.gap;
    if (gap!==undefined && Number.isFinite(gap) && gap>=0 && gap<=1.25 && now-c.checked>=160) {
      if (!c.reference || now-c.checked>850 || now-c.reference.t>2200) {
        c.reference = {face:c.face,t:now};
        c.moved = c.confirmed = false;
      } else {
        const first=c.reference.face;
        c.confirmed=true;
        c.moved ||= distance(first,c.face)>=.009 ||
          Math.abs(c.face.width/first.width-1)>=.04 || Math.abs(gap-first.gap!)>=.035;
      }
      c.checked = now;
    }
    if (now-c.start<1000 || c.n<5 || now-this.lastWake<4000 ||
        !c.confirmed || now-c.checked>500 || (!c.moved && now>this.manualUntil)) return result("approaching");
    this.quiet=this.quiet.filter(q=>now-q.t<repeatWindow);
    this.quietEnds=this.quietEnds.filter(t=>now-t<repeatWindow);
    const same=this.quiet.find(q=>distance(c.face,q.face)<.16 &&
      Math.abs(Math.log(c.face.width/q.face.width))<.29);
    // A new guest walking closer can use the same spot. After two unanswered
    // calls even a moving pattern must wait. The manual call path stays open.
    const approaching=c.face.width>=c.initialWidth*1.25;
    if ((same && !approaching) || this.quietEnds.length>=2) {
      if (same) same.t=now;
      this.pending=null;
      if (now-this.lastNotice<15_000) return result("locked");
      this.lastNotice=now;
      return result("suppressed");
    }
    const {cx,cy,width,height}=c.face;
    this.greeted={cx,cy,width,height};
    this.manualUntil=-Infinity;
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

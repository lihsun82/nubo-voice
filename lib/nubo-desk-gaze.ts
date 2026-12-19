import type { FacePresence } from "./nubo-face-wake-gate.ts";

const unit = (x: number) => Math.max(-1, Math.min(1, x));
const area = (f: FacePresence) => f.width * f.height;
const stable = (prev: number, next: number) => Math.abs(next-prev) < .012 ? prev : next;

// One per live desk console. Passive consumer of the existing local worker.
// No face ID, image, speech landmarks, wake state or camera permission here.
export class DeskGaze {
  private box: FacePresence | null = null;
  private at = -Infinity;

  clear() {
    this.box = null;
    this.at = -Infinity;
  }

  observe(boxes: readonly FacePresence[], at: number, now: number) {
    if (!Number.isFinite(at) || at <= this.at || now-at > 500 || at-now > 10) return;
    if (now-this.at > 620) this.clear();
    const last = this.box;
    const valid = boxes.filter(f => f && [f.cx, f.cy, f.width, f.height].every(Number.isFinite)
      && f.cx>=0 && f.cx<=1 && f.cy>=0 && f.cy<=1 && f.width>.035 && f.height>.035);
    if (!valid.length) return;
    const cost = (f: FacePresence) => last
      ? Math.hypot(f.cx-last.cx, f.cy-last.cy) + .04*Math.abs(Math.log(area(f)/area(last)))
      : -area(f);
    const next = valid.reduce((a,b) => cost(b)<cost(a) ? b : a);
    if (last && now-this.at<450 && cost(next)>Math.max(.24, last.width*.86)) return;
    this.box = {
      cx: last ? stable(last.cx,next.cx) : next.cx,
      cy: last ? stable(last.cy,next.cy) : next.cy,
      width:next.width, height:next.height,
    };
    this.at = at;
  }

  sample(now: number) {
    const b = this.box;
    if (!b || now-this.at > 570 || this.at-now > 50) return null;
    // ImageBitmap is unmirrored. Convert once to the guest's view.
    return {x:unit((.5-b.cx)*2.95), y:unit((b.cy-.47)*3.20)};
  }
}

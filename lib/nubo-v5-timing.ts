// Provider intervals refer to a session clock, not the instant a caption arrives.
// Anchor to audible onsets, keep relative timing within a reply, and discard stale
// fragments. Missing text never blocks the original audio.
type Fragment = { id: number; text: string; from: number; to: number };
export type V5Pose = {
  mode: "listen" | "smile" | "speak" | "check";
  level: number; id: number; text: string; duration: number; elapsed: number;
};
export class DeskLipClock {
  private queue: Fragment[] = [];
  private serial = 0;
  private offset: number | null = null;
  private firstAudio = -Infinity;
  private lastAudio = -Infinity;
  private lastCaption = -Infinity;
  private lastInput = -Infinity;
  private lastEnd = -Infinity;
  private first = true;
  private greeting = true;

  reset() {
    this.queue.length = 0;
    this.offset = null;
    this.lastAudio = this.firstAudio = this.lastCaption = this.lastInput = this.lastEnd = -Infinity;
    this.first = this.greeting = true;
  }

  guest() {
    this.queue.length = 0;
    this.offset = null;
    this.lastCaption = this.lastEnd = this.firstAudio = -Infinity;
    this.first = false;
    this.greeting = false;
  }

  caption(text: string, from: number | undefined, to: number | undefined, now: number) {
    if (!text || text.length > 512) return;
    if (now - this.lastCaption > 1700 && now - this.lastAudio > 550) {
      this.queue.length = 0;
      this.offset = null;
      this.lastEnd = -Infinity;
    }
    this.lastCaption = now;
    const timed = typeof from === "number" && Number.isFinite(from) && from >= 0 &&
      typeof to === "number" && Number.isFinite(to) && to > from && to - from < 20000;
    if (!timed) return;
    if (to <= this.lastEnd && this.queue.length && from < this.queue.at(-1)!.from) return;
    const previous = this.queue.at(-1);
    if (previous && previous.from === from && previous.to === to && previous.text.length + text.length <= 512) {
      previous.text += text;
      previous.id = ++this.serial;
      return;
    }
    if (this.lastEnd !== -Infinity && from - this.lastEnd > 1200) {
      this.queue.length = 0;
      this.offset = null;
    }
    this.queue.push({text,from,to,id:++this.serial});
    if (this.queue.length > 48) this.queue.shift();
    this.lastEnd = to;
    if (this.offset === null && now-this.lastAudio < 250 && Number.isFinite(this.firstAudio)) {
      this.offset = this.firstAudio - from;
    }
  }

  sample(now: number, strength: number, playable: boolean): V5Pose {
    const level = playable && Number.isFinite(strength) && strength > .002
      ? Math.min(1,Math.sqrt((strength-.002)*5)) : 0;
    if (level > 0) {
      if (now-this.lastAudio > 360) {
        this.firstAudio = now;
        this.greeting = this.first;
        this.first = false;
      }
      this.lastAudio = now;
    } else if (now - this.lastAudio > 800 && now - this.lastCaption > 1200) {
      this.queue.length = 0;
      this.offset = null;
    }
    const pose: V5Pose = {
      mode: playable && now-this.lastAudio < 300 ? (this.greeting ? "smile" : "speak") : "listen",
      level, text:"", elapsed:0, duration:0, id:0,
    };
    const head = this.queue[0];
    if (!level || !head) return pose;
    if (this.offset === null) this.offset = now - head.from;
    let clock = now-this.offset;
    // Re-lock on a new syllable after a short acoustic gap, without rewinding.
    if (now-this.lastInput > 65) {
      const near = this.queue.find(f => Math.abs(f.from-clock) < 85);
      if (near) {
        const shift = Math.max(-32, Math.min(32, (clock-near.from)*.5));
        this.offset += shift;
        clock -= shift;
      }
    }
    this.lastInput = now;
    while (this.queue.length && this.queue[0].to <= clock) this.queue.shift();
    const part = this.queue[0];
    if (!part || clock < part.from || !/[\u3400-\u9fff0-9０-９]/u.test(part.text)) return pose;
    return {...pose, id:part.id, text:part.text, duration:part.to-part.from, elapsed:clock-part.from};
  }
}

export type DeskAvatarFeed = {
  segment: (delta: string, start?: number, end?: number) => void;
  guest: () => void;
  level: (remote: number | undefined, playable: boolean) => void;
  reset: () => void;
};

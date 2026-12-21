// Provider intervals refer to a session clock, not the instant a caption arrives.
// Anchor to audible onsets, keep relative timing within a reply, and discard stale
// fragments. Missing text never blocks the original audio.
type Fragment = { id: number; text: string; from: number; to: number };
export type V5Pose = {
  mode: "listen" | "smile" | "speak" | "check";
  level: number; id: number; text: string; duration: number; elapsed: number;
  laptopMs: number;
};
export const LAPTOP_MS = 4000;
const queries = new Set([
  "search_nearby","research_now","get_weather","travel_plan","get_guest_guide","get_guest_kiosk_buttons",
  "get_jinxin_room_rates","pms_check_availability","pms_check_rest_availability","pms_lookup_reservation",
  "pms_group_inquiry","get_current_time",
]);

// Some replies announce a search before the first tool event. The hint affects
// the portrait only. It cannot start a request or confirm any hotel inventory.
const promiseOfLookup = /(?:正[在於]?|還在|仍在|幫[您你]|為[您你]|讓我|我來|我先|馬上|稍等.{0,5}我)(?:為[您你]|幫[您你]|再|先|來|繼續|立即|馬上|在){0,4}(?:查詢|查找|查一下|查看|查核|查證|確認|搜尋|查空房|查房|找一下)|(?:確認|查詢|搜尋|查找)中|(?:i(?:'m| am|'ll)|let me|still) (?:just |still |double[ -]?)?(?:check(?:ing)?|look(?:ing)? (?:up|into)|search(?:ing)?)\b|(?:確認|検索|お調べ)(?:中|して|いたし|します)|확인 중|đang (?:kiểm tra|tìm kiếm)/iu;
const resolved = /(?:查詢|搜尋|確認|查找)(?:成功|失敗|不到|不了|完成|結果|到|好了|過了)|(?:無法|不能|沒辦法|不需要)(?:幫[您你])?(?:查|確認|搜尋)|已(?:經)?(?:為[您你]|幫[您你])?(?:查|確認|找到)|(?:找到|查到|查不到|沒有空房|已客滿)|\b(?:i found|i checked|unavailable|couldn.t find|can.t check)\b/iu;
export class DeskLipClock {
  // Opt in on the desk. Paired X1 rooms keep their original four-second shot.
  private desk: boolean;
  private toolOnly: boolean;
  constructor(desk = false, toolOnly = false) { this.desk = desk; this.toolOnly = toolOnly; }
  private hintUntil = -Infinity;
  private briefUntil = -Infinity;
  private words = "";
  private matchedHint = false;
  private lastTool = -Infinity;
  private checkFrame = false;
  private hint(text:string, now:number) {
    const fresh = now - this.lastCaption > 1400;
    if (fresh) {
      this.words = "";
      this.matchedHint = false;
      // A new response starts after the introductory phrase.
      this.hintUntil = -Infinity;
    }
    this.words = (this.words + text).slice(-110);
    const phrase = this.words.replace(/[\s，、]/gu,"");
    if (resolved.test(phrase) || resolved.test(this.words)) {
      this.hintUntil = this.briefUntil = -Infinity;
      this.matchedHint = true;
    } else if (!this.pending && !this.matchedHint && now - this.lastTool > 1200 &&
               (promiseOfLookup.test(phrase) || promiseOfLookup.test(this.words))) {
      this.hintUntil = now + 16000;
      this.matchedHint = true;
    }
  }

  private lookups = new Map<symbol,number>();
  private showLaptop = false;
  private laptopUntil = -Infinity;

  get pending() { return this.lookups.size > 0; }

  // Tie each completion to a single request. A late result from a previous
  // guest cannot re-open the desk shot after a hangup or interruption.
  beginLookup(name: string, now = performance.now()) {
    if (!queries.has(name)) return;
    if (this.desk) {
      // A real request supersedes any spoken hint. Each disposer owns one
      // request, including across guest changes and overlapping calls.
      this.hintUntil = -Infinity;
      this.matchedHint = true;
      const key = Symbol();
      this.lookups.set(key,now);
      this.lastTool = now;
      return (ended = performance.now()) => {
        if (!this.lookups.delete(key)) return;
        this.lastTool = ended;
        // Let a cache hit be visible briefly, but make way for actual speech.
        if (!this.pending && ended - now < 800) this.briefUntil = now + 800;
      };
    }
    // One uninterrupted shot per search. Parallel tool calls share the
    // current four seconds. Completion only updates the network status.
    if (!this.pending && now >= this.laptopUntil) this.showLaptop = true;
    const key = Symbol();
    this.lookups.set(key,now);
    return () => { this.lookups.delete(key); };
  }

  private clearLookup() {
    this.lookups.clear();
    this.words = "";
    this.matchedHint = this.checkFrame = false;
    this.hintUntil = this.briefUntil = this.lastTool = -Infinity;
    this.showLaptop = false;
    this.laptopUntil = -Infinity;
  }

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
    this.clearLookup();
    this.queue.length = 0;
    this.offset = null;
    this.lastAudio = this.firstAudio = this.lastCaption = this.lastInput = this.lastEnd = -Infinity;
    this.first = this.greeting = true;
  }

  guest() {
    this.clearLookup();
    this.queue.length = 0;
    this.offset = null;
    this.lastCaption = this.lastEnd = this.firstAudio = -Infinity;
    this.first = false;
    this.greeting = false;
  }

  caption(text: string, from: number | undefined, to: number | undefined, now: number) {
    if (!text || text.length > 512) return;
    if (this.desk && !this.toolOnly) this.hint(text, now);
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

  sample(now: number, strength: number, playable: boolean, laptop = true): V5Pose {
    for (const [key,start] of this.lookups) if (now - start >= 30000) this.lookups.delete(key);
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
    // Start at the first frame, even for a synchronous result. Captions and
    // remote audio continue advancing throughout the seated shot.
    if (!laptop) this.laptopUntil = -Infinity;
    else if (this.showLaptop) this.laptopUntil = now + LAPTOP_MS;
    this.showLaptop = false;
    const audible = playable && now-this.lastAudio < 300;
    if (this.desk && audible) {
      // Stop the visual fallback when a reply follows a real silence.
      if (this.checkFrame && now-this.lastCaption > 1150) this.hintUntil = -Infinity;
      this.briefUntil = -Infinity;
    }
    const checking = this.desk
      ? laptop && (this.toolOnly && this.pending || !audible && (this.pending || now < this.hintUntil || now < this.briefUntil))
      : now < this.laptopUntil;
    this.checkFrame = checking;
    const pose: V5Pose = {
      mode: checking ? "check" : playable && now-this.lastAudio < 300 ? (this.greeting ? "smile" : "speak") : "listen",
      // A delayed first draw may finish its four seconds. A cancellation
      // clears the grant immediately, even if the network result is late.
      laptopMs: !this.desk && Number.isFinite(this.laptopUntil) ? LAPTOP_MS : 0,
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
  opening?: (value:number) => void;
  beginLookup: (name:string) => (() => void) | undefined;
  segment: (delta: string, start?: number, end?: number) => void;
  guest: () => void;
  level: (remote: number | undefined, playable: boolean) => void;
  reset: () => void;
};

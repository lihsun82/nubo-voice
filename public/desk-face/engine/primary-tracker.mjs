import { mouthSignal } from "./mouth-signal.mjs";

const holdMs = 1200;
function distance(a, b) {
  return Math.hypot(a.cx - b.cx, a.cy - b.cy) + .13 * Math.abs(Math.log(a.width / b.width));
}
function priority(face) {
  return Math.sqrt(face.width * face.height) * (1 - .2 * Math.abs(face.cx - .5));
}
function evidence(samples) {
  if (samples.length < 6 || samples.at(-1).t - samples[0].t < 350) return "unknown";
  const recentVoice = samples.filter(v => Number.isFinite(v.audio) && v.audio > v.floor).length;
  if (recentVoice < Math.ceil(samples.length * .35) || samples.some((v, i) => i && v.t - samples[i - 1].t > 300)) return "unknown";
  const signal = mouthSignal(samples, "gap");
  if (!signal) return "unknown";
  if (signal.span > .055 && signal.motion > .013 && signal.sync > .12) return "speaking";
  if (signal.span < .03 && signal.motion < .014) return "still";
  return "unknown";
}

export class PrimaryTracker {
  constructor() { this.tracks = []; this.nextId = 1; this.primary = null; }
  step(faces, t, audio = null, floor = null) {
    this.tracks = this.tracks.filter(track => t - track.seen <= holdMs);
    if (!this.tracks.includes(this.primary)) this.primary = null;
    const candidates = [];
    for (const track of this.tracks) {
      faces.forEach((face, index) => {
        const d = distance(track.face, face);
        if (d < Math.max(.105, Math.min(.24, track.face.width * .68))) candidates.push({ track, index, d });
      });
    }
    const matches = new Map(), used = new Set(), ambiguous = new Set();
    for (const pair of candidates.sort((a, b) => a.d - b.d)) {
      if (used.has(pair.track) || matches.has(pair.index)) continue;
      if (candidates.some(other => other !== pair && (other.index === pair.index || other.track === pair.track)
          && Math.abs(other.d - pair.d) < .035)) {
        ambiguous.add(pair.index); continue;
      }
      matches.set(pair.index, pair.track); used.add(pair.track);
    }
    const visible = [];
    faces.forEach((face, index) => {
      if (ambiguous.has(index) && !matches.has(index)) return;
      let track = matches.get(index);
      if (!track) {
        track = { id: this.nextId++, samples: [], seen: t, face };
        this.tracks.push(track);
      }
      if (t - track.seen > 300) track.samples = [];
      track.seen = t; track.face = face;
      track.samples.push({ t, gap: face.gap, audio, floor: Number.isFinite(floor) ? floor : Infinity });
      track.samples = track.samples.filter(s => t - s.t <= 900);
      visible.push({ track, index, evidence: evidence(track.samples) });
    });
    const nearest = [...visible].sort((a, b) => priority(b.track.face) - priority(a.track.face))[0];
    const speakers = visible.filter(v => v.evidence === "speaking");
    if (!this.primary && speakers.length === 1 && !ambiguous.size) this.primary = speakers[0].track;
    const selected = visible.find(v => v.track === this.primary);
    let observation = "等待臉部入鏡";
    if (this.primary && !selected) observation = "主講者暫時離開或被遮擋，保留原位";
    else if (ambiguous.size) observation = "兩張臉靠得太近，暫停判定";
    else if (speakers.length > 1) observation = "多人嘴型同時變動，聲音歸屬待確認";
    else if (speakers.length && selected && speakers[0] !== selected) observation = "另一位入鏡者在動嘴，維持原主講者";
    else if (selected?.evidence === "speaking") observation = "主講者嘴型與收音同步";
    else if (visible.length && visible.every(v => v.evidence === "still")) observation = "有收音，畫面內未見同步嘴動";
    else if (selected) observation = "持續追蹤原主講者";
    else if (nearest) observation = Number.isFinite(floor) ? "已有候選人，等待嘴型與聲音同步" : "已有候選人，可加入收音測試主講者";
    return { selected: selected?.index ?? -1, candidate: this.primary ? -1 : nearest?.index ?? -1,
      id: this.primary?.id ?? null, observation };
  }
}

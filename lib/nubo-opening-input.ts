// All samples here are mono, 16 kHz and local to one outgoing call.
const RATE = 16_000;
const MAX_SAMPLES = 30 * RATE;
const PREROLL = RATE / 4;
const QUIET_TAIL = RATE * 0.8;

const BLOCK = 640;
type Recording = { samples: Float32Array; started: number; envelope: Float32Array };
const HOP = 32;
const WINDOW = 80;

// The energy contour survives the phase and gain changes introduced by a
// loudspeaker, a room and the microphone's automatic gain control.
function envelope(samples: Float32Array) {
  const result = new Float32Array(Math.floor(samples.length / HOP));
  let previous = 0;
  for (let i = 0; i < result.length; i++) {
    let energy = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j++) {
      const current = samples[j];
      energy += (current - 0.94 * previous) ** 2;
      previous = current;
    }
    result[i] = Math.sqrt(energy / HOP);
  }
  return result;
}

// Independent speech can resemble a vowel in the welcome. Only accept a
// match when successive windows follow the same part of the recording.
function recordedWelcomeBlocks(raw: Float32Array, ends: number[], welcome: Recording) {
  const source = envelope(raw);
  const ref = welcome.envelope;
  const matches = new Int32Array(ends.length).fill(-1);
  const mask = new Uint8Array(ends.length);
  if (ref.length < WINDOW) return mask;
  const sums = new Float64Array(ref.length + 1);
  const squares = new Float64Array(ref.length + 1);
  for (let i = 0; i < ref.length; i++) {
    sums[i + 1] = sums[i] + ref[i];
    squares[i + 1] = squares[i] + ref[i] ** 2;
  }
  const step = BLOCK / HOP;
  for (let b = 0; b < ends.length; b++) {
    const elapsed = ends[b] - welcome.started;
    if (elapsed < -60 || elapsed > welcome.samples.length / RATE * 1000 + 800) continue;
    const start = b * step;
    if (start + WINDOW > source.length) break;
    let sum = 0, square = 0;
    for (let i = 0; i < WINDOW; i++) { sum += source[start + i]; square += source[start + i] ** 2; }
    const energy = square - sum ** 2 / WINDOW;
    if (energy < 1e-9) continue;
    let best = 0.72;
    const expected = Math.round(elapsed * RATE / (1000 * HOP)) - step;
    const lo = Math.max(0, expected - 400);
    const hi = Math.min(ref.length - WINDOW, expected + 200);
    for (let j = lo; j <= hi; j++) {
      const total = sums[j + WINDOW] - sums[j];
      const variance = squares[j + WINDOW] - squares[j] - total ** 2 / WINDOW;
      // A second voice can raise the microphone energy while the contour
      // of the speaker remains faintly visible underneath it.
      if (variance < 1e-9 || energy * total ** 2 < 0.5 * variance * sum ** 2) continue;
      let dot = -sum * total / WINDOW;
      for (let i = 0; i < WINDOW; i++) dot += source[start + i] * ref[j + i];
      const score = dot / Math.sqrt(energy * variance);
      if (score > best) { best = score; matches[b] = j; }
    }
  }
  for (let b = 0; b + 1 < matches.length; b++) {
    if (matches[b] < 0 || matches[b + 1] < 0 || Math.abs(matches[b + 1] - matches[b] - step) > 4) continue;
    // Each matching window covers four blocks, including their final vowels.
    mask.fill(1, b, Math.min(mask.length, b + 1 + WINDOW / step));
  }
  // When a distinct voice is present, keep the whole phrase intact. Do not
  // cut individual syllables on the strength of a coincidental contour.
  let matchedEnergy = 0, totalEnergy = 0, matchedBlocks = 0;
  for (let b = 0; b < mask.length; b++) {
    if (ends[b] < welcome.started || ends[b] > welcome.started + welcome.samples.length / RATE * 1000 + 800) continue;
    const end = Math.min(raw.length, (b + 1) * BLOCK);
    let energy = 0;
    for (let i = b * BLOCK; i < end; i++) energy += raw[i] ** 2;
    totalEnergy += energy;
    if (mask[b]) { matchedEnergy += energy; matchedBlocks++; }
  }
  if (matchedBlocks < 20 || matchedEnergy < 0.8 * totalEnergy) mask.fill(0);
  return mask;
}

export class NuboOpeningInput {
  private raw: Float32Array | null = null;
  private length = 0;
  private ends: number[] = [];
  private recordings: Recording[] = [];

  reference(samples: Float32Array, started: number) {
    this.recordings.push({ samples, started, envelope: envelope(samples) });
  }

  // The capture callback must keep up with mobile devices delivering 10 ms
  // frames. Copy samples here and match the speaker recording at handoff.
  capture(frame: Float32Array, at: number) {
    const size = Math.min(frame.length, MAX_SAMPLES - this.length);
    if (!size) return;
    this.raw ??= new Float32Array(MAX_SAMPLES);
    this.raw.set(frame.subarray(0, size), this.length);
    const end = this.length + size;
    for (let block = Math.floor(this.length / BLOCK); block * BLOCK < end; block++) {
      const remaining = end - Math.min(end, (block + 1) * BLOCK);
      this.ends[block] = at - remaining * 1000 / RATE;
    }
    this.length = end;
  }

  // Ignore scaled copies of the local recording; mixed guest speech survives.
  private isRecording(frame: Float32Array, end: number, output: Recording) {
    if (frame.length < 100) return false;
    const expected = Math.round((end - output.started) * RATE / 1000) - frame.length;
    const lo = Math.max(1 - frame.length, expected - RATE / 2);
    const hi = Math.min(output.samples.length - 1, expected + RATE / 8);
    if (hi < lo) return false;
    const stride = Math.max(2, Math.floor(frame.length / 40));
    let energy = 0;
    for (let i = 0; i < frame.length; i += stride) energy += frame[i] ** 2;
    for (let offset = lo; offset <= hi; offset += 2) {
      let dot = 0, referenceEnergy = 0;
      for (let i = 0; i < frame.length; i += stride) {
        const ref = output.samples[offset + i] ?? 0;
        dot += frame[i] * ref;
        referenceEnergy += ref * ref;
      }
      if (referenceEnergy > 0 && dot * dot > 0.92 * energy * referenceEnergy) return true;
    }
    return false;
  }

  // If the caller has already spoken over the ring, hand the microphone to
  // Live immediately. A known reference is required to rule out speaker echo.
  hasSpeechBeforeGreeting() {
    const ring = this.recordings[0];
    if (!this.raw || !ring) return false;
    const raw = this.raw.subarray(0, this.length);
    const echo = recordedWelcomeBlocks(raw, this.ends, ring);
    let voiced = 0;
    for (let pos = 0; pos + BLOCK <= raw.length; pos += BLOCK) {
      const block = pos / BLOCK;
      if (echo[block]) continue;
      const frame = raw.subarray(pos, pos + BLOCK);
      let energy = 0;
      for (const sample of frame) energy += sample * sample;
      if (energy > BLOCK * 0.012 ** 2 && !this.isRecording(frame, this.ends[block], ring)) {
        if (++voiced >= 7) return true;
      }
    }
    return false;
  }

  take(at = performance.now()): Float32Array {
    const raw = this.raw;
    if (!raw) return new Float32Array();
    const welcome = this.recordings[1];
    const echo = welcome && recordedWelcomeBlocks(raw.subarray(0, this.length), this.ends, welcome);
    let first = -1;
    let last = 0;
    for (let pos = 0; pos < this.length; pos += BLOCK) {
      const frame = raw.subarray(pos, Math.min(pos + BLOCK, this.length));
      let energy = 0;
      for (const value of frame) energy += value * value;
      if (energy <= frame.length * 0.003 ** 2) continue;
      const end = this.ends[pos / BLOCK];
      if (echo?.[pos / BLOCK] || this.recordings.some(recording => this.isRecording(frame, end, recording))) {
        frame.fill(0);
        continue;
      }
      if (first < 0) first = Math.max(0, pos - PREROLL);
      last = pos + frame.length;
    }
    // Device tracks may suspend callbacks in silence. Include that real
    // elapsed pause so the voice service recognizes a finished first question.
    const lastAt = this.ends[this.ends.length - 1];
    const gap = Math.round(Math.max(0, at - lastAt) * RATE / 1000);
    const end = Math.min(MAX_SAMPLES, this.length + gap, last + QUIET_TAIL);
    const samples = first < 0 ? new Float32Array() : raw.slice(first, end);
    this.raw = null;
    this.length = 0;
    this.ends = [];
    this.recordings = [];
    return samples;
  }
}

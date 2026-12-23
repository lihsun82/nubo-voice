// One mono WebRTC sender. Only post-trigger samples from the selected call
// input (after any desk gate) enter this short-lived queue. No PCM crosses
// the worklet port. Render silence until the provider accepts the session.
class NuboLiveOpening extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // Only face-woken desks use longer evidence. Keep the pre-roll and
    // forward every buffered syllable regardless of this local cue.
    this.deskWake=!!options?.processorOptions?.deskWake;
    this.confirmSamples = sampleRate * (options?.processorOptions?.deskWake ? .24 : .075);
    this.blocks = [];
    this.read = 0;
    this.capturing = false;
    this.live = false;
    this.direct = false;
    this.quiet = 0;
    this.voice = 0;
    this.first = -1;
    this.pre = 0;
    this.monitor = true;
    this.notified = false;
    this.port.onmessage = ({data}) => {
      if (data === "arm") this.capturing = true;
      if (data === "greeted") this.monitor = false;
      if (data === "ready" && !this.live) {
        this.live = true;
        // Keep the beginning of a quiet syllable, not seconds of setup silence.
        this.read = Math.max(0, (this.first < 0 ? this.blocks.length : this.first) - this.pre);
        if (this.first < 0 && !this.voice) this.finish();
      }
      if (data === "stop") {
        this.stopped = true;
        this.blocks = [];
      }
    };
  }
  finish() {
    this.direct = true;
    this.blocks = [];
    this.read = 0;

  }
  process(inputs, outputs) {
    if (this.stopped) return false;
    const out = outputs[0][0], mic = inputs[0]?.[0];
    if (!this.capturing) return true;
    if (this.direct && (!this.monitor || this.notified)) {
      if (mic) out.set(mic);
      return true;
    }
    const n = out.length;
    this.pre = Math.ceil(.16 * sampleRate / n);
    let power = 0;
    if (mic) for (let i=0; i<n; i++) power += mic[i]*mic[i];
    const rms = Math.sqrt(power/n);
    const loud = rms > .005;
    this.quiet = loud ? 0 : this.quiet + n;
    if (loud && this.first < 0) this.first = this.blocks.length;
    this.voice = Math.max(0, this.voice + (rms >= .015 ? n : -2*n));
    if (this.deskWake && !this.candidate && this.voice>.075*sampleRate) {
      this.candidate=true;
      this.port.postMessage("candidate");
    }
    if (!this.notified && this.voice > this.confirmSamples) {
      this.notified = true;
      this.port.postMessage("speech");
    }
    if (this.direct) {
      if (mic) out.set(mic);
      return true;
    }
    if (!this.live && this.blocks.length*n >= sampleRate*6) {
      // Never forward a truncated command when a connection stalls.
      if (this.first >= 0) {
        this.port.postMessage("overflow");
        this.stopped = true;
        this.blocks = [];
        return false;
      }
      this.blocks = this.blocks.slice(-this.pre);
    }
    this.blocks.push({pcm:mic ? mic.slice() : new Float32Array(n), quiet:this.quiet});
    if (this.live) {
      // Skip only accumulated pauses. Keep real-time speech at the exact
      // original rate and retain both ends of each pause. After catch-up the
      // worklet becomes a plain pass-through for the rest of this call.
      let block = this.blocks[this.read++];
      while (block.quiet > .19*sampleRate && this.read < this.blocks.length &&
             this.blocks[this.read].quiet > 0) block = this.blocks[this.read++];
      out.set(block.pcm);
      if (this.read === this.blocks.length) this.finish();
      else if (this.read > 256) {
        this.blocks = this.blocks.slice(this.read);
        this.read = 0;
      }
    }
    return true;
  }
}
registerProcessor("nubo-live-opening", NuboLiveOpening);

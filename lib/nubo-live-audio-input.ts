const SILENCE_BEFORE_STREAM_END_MS = 950;
const MAX_CONTINUOUS_CAPTURE_GAP_MS = 200;
const CAPTURE_STALL_MS = 1400;
const NEXT_SPEECH_PREROLL_FRAMES = 12;

/** Give automatic voice detection a fallback for an already active speech turn. */
export class NuboLiveAudioInput {
  private waitingForCloudEnd = false;
  private paused = false;
  private localSpeechFrames = 0;
  private stallTimer?: ReturnType<typeof setTimeout>;
  private quietSince: number | null = null;
  private lastFrameAt: number | null = null;
  private lastSpeechAt: number | null = null;
  private readonly preroll: string[] = [];
  private readonly sendAudio: (pcm: string) => void;
  private readonly sendStreamEnd: () => void;

  constructor(sendAudio: (pcm: string) => void, sendStreamEnd: () => void) {
    this.sendAudio = sendAudio;
    this.sendStreamEnd = sendStreamEnd;
  }

  startCloudActivity() {
    this.waitingForCloudEnd = true;
    this.quietSince = null;
  }

  private clearStallTimer() {
    clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
  }

  private watchForCaptureStall() {
    if (this.stallTimer !== undefined) return;
    const check = () => {
      this.stallTimer = undefined;
      if (this.paused || this.lastFrameAt === null || this.lastSpeechAt === null) return;
      const remaining = CAPTURE_STALL_MS - (performance.now() - this.lastFrameAt);
      if (remaining > 0) this.stallTimer = setTimeout(check, remaining);
      else this.flushCapturedPause();
    };
    this.stallTimer = setTimeout(check, CAPTURE_STALL_MS);
  }

  finishBufferedSpeech(endsInSilence: boolean) {
    if (endsInSilence) this.flushCapturedPause();
    else if (this.lastSpeechAt !== null) {
      this.localSpeechFrames = Math.max(this.localSpeechFrames, 4);
      this.watchForCaptureStall();
    }
  }

  endCloudActivity() {
    this.clearStallTimer();
    this.waitingForCloudEnd = false;
    this.quietSince = null;
    const lastSpeechAt = this.lastSpeechAt;
    this.lastSpeechAt = null;
    this.localSpeechFrames = 0;
    return lastSpeechAt;
  }

  flushCapturedPause() {
    if (this.paused || this.lastSpeechAt === null) return;
    this.waitingForCloudEnd = false;
    this.paused = true;
    this.clearStallTimer();
    this.localSpeechFrames = 0;
    this.sendStreamEnd();
  }

  write(pcm: string, possibleSpeech = false) {
    const now = performance.now();
    const captureInterrupted = this.lastFrameAt === null ||
      now - this.lastFrameAt > MAX_CONTINUOUS_CAPTURE_GAP_MS;
    this.lastFrameAt = now;

    if (this.paused) {
      if (!possibleSpeech) {
        if (this.preroll.length === NEXT_SPEECH_PREROLL_FRAMES) this.preroll.shift();
        this.preroll.push(pcm);
        return;
      }
      this.paused = false;
      this.localSpeechFrames = 0;
      for (const frame of this.preroll) this.sendAudio(frame);
      this.preroll.length = 0;
    }

    this.sendAudio(pcm);
    if (possibleSpeech) {
      if (this.lastSpeechAt === null || now - this.lastSpeechAt > MAX_CONTINUOUS_CAPTURE_GAP_MS) this.localSpeechFrames = 0;
      this.localSpeechFrames++;
      this.lastSpeechAt = now;
      this.quietSince = now;
      if (this.waitingForCloudEnd || this.localSpeechFrames >= 4) this.watchForCaptureStall();
      return;
    }
    // Some sessions deliver no ACTIVITY_START at all. Several voiced frames
    // followed by sustained silence are enough to flush a short local turn.
    if ((!this.waitingForCloudEnd && this.localSpeechFrames < 4) || this.lastSpeechAt === null) return;

    // Capture can deliver short frames in bursts. Use elapsed time while
    // frames continue to arrive, and restart the wait after a capture stall.
    if (captureInterrupted || this.quietSince === null) this.quietSince = now;
    if (now - this.quietSince >= SILENCE_BEFORE_STREAM_END_MS) {
      this.flushCapturedPause();
    }
  }
}

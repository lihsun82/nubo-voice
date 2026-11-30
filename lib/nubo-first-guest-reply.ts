// One recovery per dial. Keep only timing and speech evidence, never a second
// recording or transcript. The normal Live response always takes precedence.
export class NuboFirstGuestReply {
  private timer?: ReturnType<typeof setTimeout>;
  private done = false;
  private recognized = false;
  private ended = false;
  private activeTools = 0;
  private voicedSince: number | null = null;
  private lastVoice: number | null = null;
  private hasSpoken = false;

  private readonly promptForAnswer: () => void;

  constructor(promptForAnswer: () => void) { this.promptForAnswer = promptForAnswer; }

  private arm() {
    clearTimeout(this.timer);
    if (this.done || this.activeTools || !(this.recognized || (this.ended && this.hasSpoken))) return;
    this.timer = setTimeout(() => {
      this.stop();
      this.promptForAnswer();
    }, this.recognized ? 2400 : 3000);
  }

  voiceFrame(now: number) {
    if (this.done) return;
    if (this.lastVoice === null || now - this.lastVoice > 240) this.voicedSince = now;
    this.lastVoice = now;
    if (this.voicedSince !== null && now - this.voicedSince >= 160) this.hasSpoken = true;
    this.ended = false;
    if (this.recognized) this.arm();
    else clearTimeout(this.timer);
  }

  transcript() {
    if (this.done) return;
    this.recognized = true;
    this.arm();
  }

  speechEnded() {
    if (this.done) return;
    this.ended = true;
    this.arm();
  }

  newTurn() {
    this.recognized = this.ended = this.hasSpoken = false;
    this.lastVoice = this.voicedSince = null;
    clearTimeout(this.timer);
  }

  toolStarted() { this.activeTools++; clearTimeout(this.timer); }
  toolFinished() { this.activeTools = Math.max(0, this.activeTools - 1); this.arm(); }

  stop() {
    this.done = true;
    clearTimeout(this.timer);
  }
}

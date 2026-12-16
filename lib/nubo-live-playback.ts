// Read only WebRTC levels. Do not reroute the media, open another microphone,
// gate guest audio, or use transcript arrival time to measure response latency.
const SAMPLE_MS = 100;
const TAIL_MS = 320;
const STALE_MS = 600;
export type VoiceGap = number | "overlap";

export function liveLevels(phase: (active: boolean) => void, gap?: (ms: VoiceGap) => void) {
  let active = false;
  let lastStats = -Infinity;
  let lastVoice = -Infinity;
  let firstHit: number | undefined;
  let fallbackUntil = -Infinity;
  let micHits = 0;
  let guestEnd: number | undefined;
  let overlap = false;

  function show(next: boolean) {
    if (next === active) return;
    active = next;
    phase(next);
  }
  function resetTiming() {
    firstHit = guestEnd = undefined;
    micHits = 0;
    overlap = false;
  }
  return {
    busy() { return active || firstHit !== undefined; },
    caption(now: number, canPlay: boolean) {
      // Older WebViews may have no incoming audio stats. Only the indicator
      // uses this fallback. Never turn a subtitle into a measured response.
      if (canPlay && now - lastStats > STALE_MS) {
        fallbackUntil = now + 950;
        show(true);
      }
    },
    sample(now: number, remote: number | undefined, mic: number | undefined, canPlay: boolean) {
      if (!canPlay) {
        resetTiming();
        lastVoice = fallbackUntil = -Infinity;
        show(false);
        return;
      }
      if (now - lastStats > STALE_MS) resetTiming();
      if (remote === undefined) {
        if (now - lastStats > STALE_MS && now >= fallbackUntil) show(false);
        return;
      }
      lastStats = now;
      fallbackUntil = -Infinity;
      // Approximate local mic-to-playout gap for opt-in diagnostics only.
      // Two adjacent samples reject brief clicks. Exclude the welcome and
      // unpaired speech, and never award a zero-millisecond score to overlap.
      if (gap && mic !== undefined) {
        // Keep quieter final syllables once speech has been established.
        micHits = mic >= (micHits >= 2 ? 0.006 : 0.012) ? micHits + 1 : 0;
        if (micHits >= 2 && !active) guestEnd = now;
      }
      if (remote >= (active ? 0.003 : 0.006)) {
        lastVoice = now;
        if (!active) {
          if (firstHit === undefined) {
            firstHit = now;
            overlap = micHits >= 2;
          } else {
            show(true);
            if (gap && guestEnd !== undefined && now - guestEnd < 15_000) {
              // A single low syllable followed by a renewed mic signal
              // between these two frames is a potential interruption too.
              const resumed = micHits > 0 && firstHit - guestEnd <= SAMPLE_MS * 1.5;
              gap(overlap || resumed || guestEnd >= firstHit ? "overlap" : Math.round(firstHit - guestEnd));
            }
            resetTiming();
          }
        }
      } else {
        firstHit = undefined;
        if (now - lastVoice >= TAIL_MS) show(false);
      }
    },
  };
}

type LevelReport = { id: string; totalAudioEnergy?: number; totalSamplesDuration?: number; audioLevel?: number };
function levelReader() {
  let previous: LevelReport | undefined;
  return (report: LevelReport) => {
    const prior = previous;
    previous = report;
    // Energy over the sampling window catches syllables between two polls.
    if (prior?.id === report.id && prior.totalAudioEnergy != null && report.totalAudioEnergy != null &&
        prior.totalSamplesDuration != null && report.totalSamplesDuration != null) {
      const duration = report.totalSamplesDuration - prior.totalSamplesDuration;
      if (duration === 0) return 0;
      const energy = report.totalAudioEnergy - prior.totalAudioEnergy;
      if (duration > 0 && energy >= 0) return Math.sqrt(energy / duration);
    }
    return report.audioLevel;
  };
}

export function monitorLivePlayback(peer: RTCPeerConnection, player: HTMLAudioElement,
  phase: (active: boolean) => void, gap?: (ms: VoiceGap) => void,
  observeRemote?: (value: number | undefined, playable: boolean) => void,
  inputLevel?: (value: number | undefined, now: number) => void) {
  const levels = liveLevels(phase, gap);
  const inbound = levelReader(), outbound = levelReader();
  let stopped = false;
  let pending = false;
  const canPlay = () => Boolean(player.srcObject && !player.paused && !player.muted && player.volume > 0);
  async function poll() {
    if (stopped || pending) return;
    pending = true;
    let remote: number | undefined;
    let mic: number | undefined;
    const observeFace = (window as Window & { nuboDeskFaceLevel?: (level: number) => void }).nuboDeskFaceLevel;
    try {
      const stats = await peer.getStats();
      stats.forEach(report => {
        if (report.kind !== "audio") return;
        if (report.type === "inbound-rtp") remote = inbound(report);
        if ((gap || observeFace || inputLevel) && report.type === "media-source") mic = outbound(report);
      });
    } catch { /* No stats on older WebViews. The media path remains untouched. */ }
    pending = false;
    if (!stopped) {
      const now = performance.now();
      levels.sample(now, remote, mic, canPlay());
      inputLevel?.(mic, now);
      if (observeRemote) {
        try { observeRemote(remote, canPlay()); } catch { /* A display cannot block the call. */ }
      }
      if (observeFace && mic !== undefined) {
        try { observeFace(mic); } catch { /* The optional display cannot interrupt playback. */ }
      }
    }
  }
  const timer = window.setInterval(poll, SAMPLE_MS);
  void poll();
  return {
    caption: () => levels.caption(performance.now(), canPlay()),
    // An explicit menu change can inject a new instruction. Let the current
    // answer finish first. If the player never goes quiet, do not cut it off.
    async waitForQuiet() {
      const until = performance.now() + 12_000;
      while (!stopped && levels.busy() && performance.now() < until) {
        await new Promise(resolve => window.setTimeout(resolve, SAMPLE_MS));
      }
      return !stopped && !levels.busy();
    },
    stop() { stopped = true; window.clearInterval(timer); },
  };
}


// Opt-in kiosk diagnostics only. Start from two adjacent samples of the
// outgoing audio, never from a caption timestamp or the wall clock.
export function languageClock() {
  let start = -Infinity, last = -Infinity, confirmed = false;
  return {
    sample(level: number | undefined, now: number) {
      if (level === undefined || level < .006) return;
      if (now-last>STALE_MS || (!confirmed && now-last>SAMPLE_MS*1.8)) {
        start=now;
        confirmed=false;
      } else if (now>last) confirmed=true;
      last=now;
    },
    detect(now: number) {
      if (!confirmed || now<last || now-last>1500) return;
      const elapsed=Math.round(now-start);
      start=last=-Infinity;
      confirmed=false;
      return elapsed;
    },
    reset() { start=last=-Infinity; confirmed=false; },
  };
}

import { getNuboGuestConfigSnapshot } from "./nubo-guest-features.ts";

// WebRTC reports cumulative audio energy. Deltas cover speech between polls,
// even when the instantaneous level at the end of the interval is silent.
type Direction = "mic" | "speaker";
type LevelReport = {
  id: string; type: string; kind?: string; mediaType?: string; remoteSource?: boolean;
  audioLevel?: number; totalAudioEnergy?: number; totalSamplesDuration?: number;
};
const threshold = { mic: 0.009, speaker: 0.004 };
const SAMPLE_MS = 500;

export function idleSeconds() {
  const value = getNuboGuestConfigSnapshot().idleSeconds;
  return Number.isInteger(value) && value >= 10 && value <= 300 ? value : 30;
}

export class LiveAudioLevels {
  private previous = new Map<string, { energy: number; duration: number }>();

  measure(reports: Pick<RTCStatsReport, "forEach">) {
    const levels: Record<Direction, number | null> = { mic: null, speaker: null };
    reports.forEach((report: LevelReport) => {
      const kind = report.kind ?? report.mediaType;
      if (kind && kind !== "audio") return;
      if (!["media-source", "inbound-rtp", "track"].includes(report.type)) return;
      const side: Direction = report.type === "inbound-rtp" || report.remoteSource ? "speaker" : "mic";
      const { totalAudioEnergy: energy, totalSamplesDuration: duration, audioLevel } = report;
      const update = (value: number) => { levels[side] = Math.max(levels[side] ?? 0, value); };
      if (typeof audioLevel === "number" && Number.isFinite(audioLevel)) update(audioLevel);
      if (typeof energy !== "number" || typeof duration !== "number" ||
          !Number.isFinite(energy) || !Number.isFinite(duration)) return;
      const last = this.previous.get(report.id);
      this.previous.set(report.id, { energy, duration });
      if (last && duration > last.duration && energy >= last.energy) {
        update(Math.sqrt((energy - last.energy) / (duration - last.duration)));
      }
    });
    return levels;
  }
}

// Older WebViews may lack local or remote getStats levels. Read only the
// missing side using the audio context already primed by the call button.
// No second microphone request, speaker connection, recording or upload.
function fallbackMeter() {
  let source: MediaStreamAudioSourceNode | undefined;
  let meter: AnalyserNode | undefined;
  const samples = new Float32Array(2048);
  function release() {
    source?.disconnect();
    meter?.disconnect();
    source = meter = undefined;
  }
  function sample(stream: MediaStream | null) {
    try {
      const context = (window as Window & { __nuboAudioContext?: AudioContext }).__nuboAudioContext;
      if (!stream || !context || context.state !== "running") return 0;
      if (!meter || source?.mediaStream !== stream) {
        release();
        source = context.createMediaStreamSource(stream);
        meter = context.createAnalyser();
        meter.fftSize = samples.length;
        source.connect(meter);
      }
      meter.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const value of samples) energy += value * value;
      return Math.sqrt(energy / samples.length);
    } catch { return 0; }
  }
  return { sample, release };
}

export function monitorLiveIdle(options: {
  peer: RTCPeerConnection;
  microphone: MediaStream;
  player: HTMLAudioElement;
  busy: () => boolean;
  onIdle: (seconds: number) => void;
}) {
  const { peer, microphone, player, busy, onIdle } = options;
  const levels = new LiveAudioLevels();
  const mic = fallbackMeter();
  const speaker = fallbackMeter();
  let last = performance.now();
  let disposed = false;
  let sampling = false;
  let lastMissing = false;
  let watchdog: number | undefined;
  let useMic = false;
  let useSpeaker = false;
  const note = () => { last = performance.now(); };

  function checkFallback() {
    if (disposed) return;
    if (useMic && mic.sample(microphone) >= threshold.mic) note();
    if (useSpeaker && player.srcObject instanceof MediaStream &&
        speaker.sample(player.srcObject) >= threshold.speaker) note();
  }

  function check() {
    if (disposed || sampling) return;
    if (busy()) note();
    sampling = true;
    let processed = false;
    function complete(reports?: RTCStatsReport) {
      if (disposed || processed) return;
      processed = true;
      sampling = false;
      clearTimeout(watchdog);
      const sample = reports ? levels.measure(reports) : { mic: null, speaker: null };
      useMic = sample.mic === null;
      useSpeaker = sample.speaker === null;
      if (!useMic) mic.release();
      if (!useSpeaker) speaker.release();
      checkFallback();
      if ((sample.mic ?? 0) >= threshold.mic || (sample.speaker ?? 0) >= threshold.speaker || busy()) note();
      const missing = useMic || useSpeaker;
      const retry = missing && !lastMissing;
      lastMissing = missing;
      const seconds = idleSeconds();
      // A single rejected stats query must not terminate an active call.
      // Re-read the live timestamp here: a transcript may have arrived
      // while the async sample was pending.
      if (!retry && performance.now() - last >= seconds * 1000) onIdle(seconds);
    }
    watchdog = window.setTimeout(() => complete(), 900);
    try { void peer.getStats().then(complete, () => complete()); }
    catch { complete(); }
  }

  const timer = window.setInterval(check, SAMPLE_MS);
  const fallback = window.setInterval(checkFallback, 100);
  const foreground = () => { if (!document.hidden) check(); };
  document.addEventListener("visibilitychange", foreground);
  window.addEventListener("nubo:native-foreground", foreground);
  check();
  return {
    note,
    dispose() {
      disposed = true;
      clearTimeout(watchdog);
      clearInterval(timer);
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("nubo:native-foreground", foreground);
      mic.release();
      speaker.release();
    },
  };
}

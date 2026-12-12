export type FacePresence = {
  cx: number;
  cy: number;
  width: number;
  height: number;
};

export type FaceWakeStatus =
  | "waiting"
  | "approaching"
  | "busy"
  | "locked"
  | "clearing";

export type FaceWakeUpdate = {
  wake: boolean;
  status: FaceWakeStatus;
  candidate: FacePresence | null;
};

const DEFAULTS = {
  stableMs: 1200,
  clearMs: 8000,
  minSamples: 5,
  maxSampleGapMs: 600,
  minWidth: 0.16,
  minHeight: 0.18,
  centerMinX: 0.18,
  centerMaxX: 0.82,
  centerMinY: 0.12,
  centerMaxY: 0.9,
  maxCenterDrift: 0.12,
  maxRelativeSizeChange: 0.4,
};

function eligible(face: FacePresence, limits: typeof DEFAULTS) {
  return Number.isFinite(face.cx) && Number.isFinite(face.cy) &&
    Number.isFinite(face.width) && Number.isFinite(face.height) &&
    face.width >= limits.minWidth && face.height >= limits.minHeight &&
    face.cx >= limits.centerMinX && face.cx <= limits.centerMaxX &&
    face.cy >= limits.centerMinY && face.cy <= limits.centerMaxY;
}

function nearestFace(faces: FacePresence[], limits: typeof DEFAULTS) {
  return faces.filter(face => eligible(face, limits))
    .sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
}

export class FaceWakeGate {
  private readonly limits: typeof DEFAULTS;
  private candidate: FacePresence | null = null;
  private candidateSince = 0;
  private candidateLastSeen = 0;
  private candidateFrames = 0;
  private lockedUntilClear = false;
  private clearSince = 0;

  constructor(overrides: Partial<typeof DEFAULTS> = {}) {
    this.limits = { ...DEFAULTS, ...overrides };
  }

  update(faces: FacePresence[], now: number, busy = false): FaceWakeUpdate {
    const candidate = nearestFace(faces, this.limits);

    if (busy) {
      this.resetCandidate();
      this.lockedUntilClear = true;
      this.clearSince = candidate ? 0 : this.clearSince || now;
      return { wake: false, status: "busy", candidate };
    }

    if (!candidate) {
      this.resetCandidate();
      if (this.lockedUntilClear) {
        if (!this.clearSince) this.clearSince = now;
        if (now - this.clearSince >= this.limits.clearMs) {
          this.lockedUntilClear = false;
          this.clearSince = 0;
          return { wake: false, status: "waiting", candidate: null };
        }
        return { wake: false, status: "clearing", candidate: null };
      }
      return { wake: false, status: "waiting", candidate: null };
    }

    this.clearSince = 0;
    if (this.lockedUntilClear) {
      return { wake: false, status: "locked", candidate };
    }

    const samePerson = this.candidate &&
      Math.hypot(candidate.cx - this.candidate.cx, candidate.cy - this.candidate.cy) <= this.limits.maxCenterDrift &&
      Math.abs(candidate.width - this.candidate.width) / Math.max(0.01, this.candidate.width) <= this.limits.maxRelativeSizeChange &&
      now - this.candidateLastSeen <= this.limits.maxSampleGapMs;

    if (!samePerson) {
      this.candidate = candidate;
      this.candidateSince = now;
      this.candidateLastSeen = now;
      this.candidateFrames = 1;
      return { wake: false, status: "approaching", candidate };
    }

    this.candidate = candidate;
    this.candidateLastSeen = now;
    this.candidateFrames++;
    if (now - this.candidateSince < this.limits.stableMs || this.candidateFrames < this.limits.minSamples) {
      return { wake: false, status: "approaching", candidate };
    }

    this.lockedUntilClear = true;
    this.clearSince = 0;
    this.resetCandidate();
    return { wake: true, status: "locked", candidate };
  }

  private resetCandidate() {
    this.candidate = null;
    this.candidateSince = 0;
    this.candidateLastSeen = 0;
    this.candidateFrames = 0;
  }

  reset() {
    this.resetCandidate();
    this.lockedUntilClear = false;
    this.clearSince = 0;
  }
}
